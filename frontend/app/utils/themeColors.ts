// Base colors for sermon structure sections
// Introduction = Amber/Yellow, Main = Blue, Conclusion = Green
//
// IMPORTANT: When changing any color values here, also update tailwind.config.ts safelist!
// Tailwind CSS only generates CSS for classes that are statically found in code.
// Dynamic classes from variables need to be explicitly listed in safelist.
//
// Example: if you change darkBg: "bg-green-900/50" to darkBg: "bg-green-900/20",
// you MUST add 'dark:bg-green-900/20' to safelist in tailwind.config.ts

// Constants for repeated strings
const TEXT_WHITE = "text-white";
const EMERALD_BACKGROUND = 'bg-emerald-700';
const EMERALD_HOVER = 'hover:bg-emerald-800';
const BLUE_BACKGROUND = 'bg-blue-600';
const BLUE_HOVER = 'hover:bg-blue-700';

export const EMERALD_SURFACE = `${EMERALD_BACKGROUND} ${TEXT_WHITE}`;
export const EMERALD_ACTION = `${EMERALD_SURFACE} ${EMERALD_HOVER}`;
export const BLUE_SURFACE = `${BLUE_BACKGROUND} ${TEXT_WHITE}`;
export const BLUE_ACTION = `${BLUE_SURFACE} ${BLUE_HOVER}`;
/**
 * The main button of a section wears the colour of that section, the one it has on the home page and in the menu: series are violet, groups amber
 * (owner, 14.12.2026). White words on violet-600 are 5.7:1, on amber-700 5.0:1.
 */
export const SERIES_ACTION = `bg-violet-600 ${TEXT_WHITE} hover:bg-violet-700`;
export const SERIES_BADGE = 'bg-violet-50 text-violet-700 ring-1 ring-violet-100 dark:bg-violet-950 dark:text-violet-100 dark:ring-violet-800/60';
export const GROUPS_ACTION = `bg-amber-700 ${TEXT_WHITE} hover:bg-amber-800`;
const SUBTLE_CAPTION = 'text-gray-500 dark:text-gray-400';
export const NEUTRAL_CAPTION = 'text-gray-600 dark:text-gray-300';

export const GROUP_READINESS_COLORS = {
  ready: 'text-emerald-700 dark:text-emerald-400',
  partial: 'text-amber-700 dark:text-amber-400',
  empty: SUBTLE_CAPTION,
} as const;

export const TEXT_SCALE_TRIGGER = 'bg-violet-50 text-violet-700 hover:bg-violet-100 dark:bg-violet-950 dark:text-white dark:hover:bg-violet-900';

const TEXT_BLUE_ACCENT = 'text-blue-600 dark:text-blue-400';

// Scratch material keeps the lightbulb accent used by outline reminders.
export const SCRATCH_REMINDER_COLORS = {
  toggle: 'text-amber-700 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 focus-visible:ring-amber-400/50',
  text: 'text-slate-500 dark:text-gray-400',
} as const;

export const STRUCTURE_SUGGESTION_COLORS = {
  assigned: 'border-yellow-400 bg-yellow-100 shadow-yellow-200 dark:border-yellow-500 dark:bg-yellow-950 dark:shadow-yellow-950/50',
  moved: 'border-blue-500 bg-blue-100 shadow-blue-200 dark:border-blue-500 dark:bg-blue-950 dark:shadow-blue-950/50',
  keep: 'border-green-200 bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800 dark:border-green-700 dark:bg-green-900/30 dark:text-green-400 dark:hover:bg-green-900/50 dark:hover:text-green-300',
  revert: 'border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100 hover:text-orange-800 dark:border-orange-700 dark:bg-orange-900/30 dark:text-orange-400 dark:hover:bg-orange-900/50 dark:hover:text-orange-300',
} as const;

/**
 * The name of a plan's part where the preacher has no tag of that name; his own tag's colour comes first
 * (`components/plan/PlanPartNames.tsx`). Each carries white or black words at 4.5:1 or more.
 */
export const PLAN_PART_COLORS = {
  explanation: '#0f766e',
  example: '#b45309',
  argument: '#6d28d9',
  application: '#15803d',
  bridge: '#475569',
  recap: '#475569',
  keyPhrase: '#1d4ed8',
} as const;

export const PLAN_REFINEMENT_COLORS = {
  panel: 'border-blue-200 bg-blue-50/40 dark:border-blue-800/60 dark:bg-blue-950/20',
  heading: 'text-gray-900 dark:text-gray-100',
  muted: SUBTLE_CAPTION,
  icon: TEXT_BLUE_ACCENT,
  field: 'border-gray-300 bg-white text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:ring-blue-500/20 dark:border-gray-600 dark:bg-gray-900/60 dark:text-gray-100',
  chip: 'border-gray-200 bg-white text-gray-600 hover:border-blue-300 hover:text-blue-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:border-blue-500',
  selected: 'border-blue-400 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-900/40 dark:text-blue-200',
  primary: 'bg-blue-600 text-white hover:bg-blue-700 focus-visible:ring-blue-400',
  close: 'text-gray-400 hover:bg-gray-200/60 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-100',
} as const;

// Browser/app chrome uses the existing blue identity and a light launch surface.
export const APP_THEME_COLORS = {
  theme: '#2563eb',
  background: '#ffffff',
} as const;

/**
 * The surface of every bar that can stand at the top edge of the screen: the app's bar, the preaching timer's, and the
 * strip that lends the iPad's clock its colour (`ClockStrip`). One colour, because the system keeps the first it saw.
 */
export const TOP_BAR_SURFACE = 'bg-white dark:bg-gray-950';

// Reader surfaces and an arrival's opaque fade share the same background.
export const BIBLE_READER_COLORS = {
  surface: '[--bible-reader-surface:#ffffff] dark:[--bible-reader-surface:#111827] [background-color:var(--bible-reader-surface)]',
  arrival: '[--arrival-color:#e8e8fd] dark:[--arrival-color:#272f51]',
} as const;

/** `action`: the ground of a button with white words or a white icon, dark enough to read them (4.5:1); `actionHover`: the same under the pointer. */
export const SERMON_SECTION_COLORS = {
  introduction: {
    action: "#b45309",     // Amber-700
    actionHover: "#92400e", // Amber-800
    base: "#d97706",       // Amber-600
    light: "#f59e0b",      // Amber-500
    dark: "#b45309",       // Amber-700
    bg: "bg-amber-50",
    darkBg: "bg-amber-900/40",
    border: "border-amber-200",
    darkBorder: "border-amber-800",
    hover: "hover:bg-amber-100",
    darkHover: "hover:bg-amber-900/40",
    text: "text-amber-800",
    darkText: "text-amber-200",
  },
  mainPart: {
    action: "#2563eb",     // Blue-600
    actionHover: "#1d4ed8", // Blue-700
    base: "#2563eb",       // Blue-600
    light: "#3b82f6",      // Blue-500
    dark: "#1d4ed8",       // Blue-700
    bg: "bg-blue-50",
    darkBg: "bg-blue-900/20",
    border: "border-blue-200",
    darkBorder: "border-blue-800",
    hover: "hover:bg-blue-100",
    darkHover: "hover:bg-blue-900/40",
    text: "text-blue-800",
    darkText: "text-blue-200",
  },
  conclusion: {
    action: "#15803d",     // Green-700
    actionHover: "#166534", // Green-800
    base: "#16a34a",       // Green-600
    light: "#22c55e",      // Green-500
    dark: "#15803d",       // Green-700
    bg: "bg-green-50",
    darkBg: "bg-green-900/20",
    border: "border-green-200",
    darkBorder: "border-green-800",
    hover: "hover:bg-green-100",
    darkHover: "hover:bg-green-900/40",
    text: "text-green-800",
    darkText: "text-green-200",
  }
};

// Generic UI palette for non-section elements (avoid hardcoded colors)
export const UI_COLORS = {
  danger: {
    bg: "bg-rose-50",
    darkBg: "bg-rose-900/20",
    border: "border-rose-300",
    darkBorder: "border-rose-800",
    text: "text-rose-800",
    darkText: "text-rose-200",
  },
  muted: {
    text: "text-gray-500",
    darkText: "text-gray-400",
  },
  accent: {
    bg: "bg-violet-50",
    darkBg: "bg-violet-900/20",
    border: "border-violet-300",
    darkBorder: "border-violet-800",
    text: "text-violet-800",
    darkText: "text-violet-200",
  },
  success: {
    bg: "bg-green-50",
    darkBg: "bg-green-900/30",
    border: "border-green-300",
    darkBorder: "border-green-800",
    text: "text-green-800",
    darkText: "text-green-200",
  },
  highlight: {
    bg: "bg-amber-0/95",
    darkBg: "dark:bg-amber-0/100",
    text: "text-amber-900 dark:text-amber-950",
    ring: "ring-2 ring-amber-300/90 dark:ring-amber-200/90",
    weight: "font-semibold",
  },
  button: {
    primary: {
      bg: "bg-violet-600",
      hover: "hover:bg-violet-700",
      darkBg: "bg-violet-600",
      darkHover: "hover:bg-violet-700",
      text: TEXT_WHITE,
    },
    structure: {
      bg: "bg-amber-700",
      hover: "hover:bg-amber-800",
      darkBg: "bg-amber-700",
      darkHover: "hover:bg-amber-800",
      text: TEXT_WHITE,
    },
    plan: {
      bg: "bg-blue-600",
      hover: "hover:bg-blue-700",
      darkBg: "bg-blue-600",
      darkHover: "hover:bg-blue-700",
      text: TEXT_WHITE,
    },
    switcher: {
      gradient: "from-amber-500 to-blue-500",
      darkGradient: "from-amber-400 to-blue-400",
      border: "border-gray-200",
      darkBorder: "border-gray-700",
      bg: "bg-white",
      darkBg: "bg-gray-800",
      activeText: TEXT_WHITE,
      inactiveText: "text-gray-700",
      darkInactiveText: "text-gray-200",
    },
  },
  verseNumber: {
    // Extra subtle for superscript verse markers
    text: "text-gray-300",
    darkText: "text-gray-600",
  },
  neutral: {
    bg: "bg-gray-50",
    darkBg: "bg-gray-800",
    border: "border-gray-200",
    darkBorder: "border-gray-700",
    text: "text-gray-800",
    darkText: "text-gray-100",
  }
};

// Shared highlight token for search/result emphasis
export const HIGHLIGHT_COLORS = UI_COLORS.highlight;

// Timer control palette (centralized to avoid hardcoded colors in components)
export const TIMER_CONTROL_COLORS = {
  surface: {
    light: '#f8fafc',
    dark: '#0f172a',
  },
  border: {
    light: 'rgba(15, 23, 42, 0.08)',
    dark: 'rgba(255, 255, 255, 0.08)',
  },
  divider: {
    light: 'rgba(148, 163, 184, 0.35)',
    dark: 'rgba(75, 85, 99, 0.6)',
  },
  play: {
    start: SERMON_SECTION_COLORS.mainPart.light,
    end: SERMON_SECTION_COLORS.mainPart.base,
  },
  pause: {
    start: SERMON_SECTION_COLORS.introduction.light,
    end: SERMON_SECTION_COLORS.introduction.base,
  },
  resume: {
    start: SERMON_SECTION_COLORS.conclusion.light,
    end: SERMON_SECTION_COLORS.conclusion.base,
  },
  stop: {
    start: '#f43f5e', // Rose-500
    end: '#e11d48',   // Rose-600
  },
  skip: {
    start: '#a855f7', // Violet-500
    end: '#7c3aed',   // Violet-600
  },
  disabled: 'rgba(148, 163, 184, 0.45)',
} as const;

export const FLAT_RECORDER_COLORS = {
  active: {
    root: "border-rose-300 bg-rose-600 text-white shadow-sm shadow-rose-500/25 dark:border-rose-300/70 dark:bg-rose-600",
    pause: "bg-amber-400 text-slate-950 hover:bg-amber-300 focus-visible:ring-amber-200",
    resume: "bg-sky-700 text-white hover:bg-sky-800 focus-visible:ring-sky-200",
    cancel: "border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 hover:text-rose-700 focus-visible:ring-rose-300 dark:border-rose-200/80 dark:bg-rose-100 dark:text-rose-700 dark:hover:bg-rose-200",
    finish: "border-emerald-300/70 bg-emerald-700 text-white shadow-sm shadow-emerald-500/20 hover:bg-emerald-800 focus-visible:ring-emerald-200",
    divider: "border-white/25",
  },
} as const;

// Navigation item accent palettes (keep navigation styling consistent across workspaces)
// Each category nav item carries its own accent: `pill`/`menu`/`indicator` for the
// active state, and `hover` for the inactive hover state (category-tinted highlight).
const NAV_ITEM_THEMES = {
  default: {
    pill: 'border-blue-500 text-blue-600 dark:border-blue-400 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40',
    menu: 'text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40',
    indicator: 'text-blue-600 dark:text-blue-300',
    hover: 'hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 dark:hover:border-blue-500/40 dark:hover:bg-blue-950/40 dark:hover:text-blue-300'
  },
  bible: {
    pill: 'border-indigo-500 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40',
    menu: 'text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40',
    indicator: 'text-indigo-600 dark:text-indigo-300',
    hover: 'hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300'
  },
  studies: {
    pill: 'border-emerald-500 text-emerald-600 dark:border-emerald-400 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-900/30',
    menu: 'text-emerald-600 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-900/30',
    indicator: 'text-emerald-600 dark:text-emerald-200',
    hover: 'hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:border-emerald-500/40 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-200'
  },
  prayer: {
    pill: 'border-rose-400 text-rose-600 dark:border-rose-400 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40',
    menu: 'text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40',
    indicator: 'text-rose-600 dark:text-rose-300',
    hover: 'hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:hover:border-rose-500/40 dark:hover:bg-rose-950/40 dark:hover:text-rose-300'
  },
  series: {
    pill: 'border-violet-500 text-violet-600 dark:border-violet-400 dark:text-violet-200 bg-violet-50 dark:bg-violet-950/40',
    menu: 'text-violet-600 dark:text-violet-200 bg-violet-50 dark:bg-violet-950/40',
    indicator: 'text-violet-600 dark:text-violet-200',
    hover: 'hover:border-violet-200 hover:bg-violet-50 hover:text-violet-700 dark:hover:border-violet-500/40 dark:hover:bg-violet-950/40 dark:hover:text-violet-200'
  },
  groups: {
    pill: 'border-amber-500 text-amber-700 dark:border-amber-400 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40',
    menu: 'text-amber-700 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40',
    indicator: 'text-amber-700 dark:text-amber-200',
    hover: 'hover:border-amber-200 hover:bg-amber-50 hover:text-amber-700 dark:hover:border-amber-500/40 dark:hover:bg-amber-950/40 dark:hover:text-amber-200'
  },
  calendar: {
    pill: 'border-cyan-500 text-cyan-700 dark:border-cyan-400 dark:text-cyan-200 bg-cyan-50 dark:bg-cyan-950/40',
    menu: 'text-cyan-700 dark:text-cyan-200 bg-cyan-50 dark:bg-cyan-950/40',
    indicator: 'text-cyan-700 dark:text-cyan-200',
    hover: 'hover:border-cyan-200 hover:bg-cyan-50 hover:text-cyan-700 dark:hover:border-cyan-500/40 dark:hover:bg-cyan-950/40 dark:hover:text-cyan-200'
  }
} as const;

/**
 * Surfaces for the sermon↔study-note link, in the accent of the thing they LEAD TO.
 *
 * The chip on a sermon and the picker dialog are studies-green because they take you to a
 * note; the rows on a note are sermons-blue because they take you to a sermon. Keeping the
 * literals here rather than inside the components is the repository's rule — a palette or
 * contrast change has to reach every surface, and a component that spelled its own emerald
 * would quietly stay behind. Full class strings only: Tailwind's JIT does not see composed
 * names.
 */
export const SOURCE_NOTE_COLORS = {
  /** The picker dialog, which is about choosing a NOTE. */
  dialogAccentBar: 'bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400',
  dialogEyebrow:
    'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-100 dark:ring-emerald-800/60',
  searchFocus:
    'focus:border-emerald-400 focus:ring-2 focus:ring-emerald-200 dark:focus:border-emerald-500 dark:focus:ring-emerald-900',
  rowSelected: 'border-emerald-400 bg-emerald-50/70 dark:border-emerald-500/60 dark:bg-emerald-900/20',
  rowIdle:
    'border-gray-200 hover:border-emerald-200 hover:bg-emerald-50/40 dark:border-gray-700 dark:hover:border-emerald-500/40 dark:hover:bg-emerald-900/10',
  checkbox: 'text-emerald-600 focus:ring-emerald-500',
  refChip: 'bg-emerald-100/70 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-100',
  primaryButton: EMERALD_ACTION,
  /** The reverse block on a note, which is about opening a SERMON. */
  reverseHeading: TEXT_BLUE_ACCENT,
} as const;

/**
 * BIRTH OF A SERMON FROM A NOTE — the dialog on the note page that creates one.
 *
 * Same shell as the picker above, opposite accent: the picker chooses a NOTE and wears
 * green; this one produces a SERMON and wears blue, so the colour says where you end up
 * before you read a word. Literals on purpose — Tailwind only compiles what it can see.
 */
export const NOTE_TO_SERMON_COLORS = {
  dialogAccentBar: 'bg-gradient-to-r from-blue-600 via-blue-500 to-sky-400',
  dialogEyebrow:
    'bg-blue-50 text-blue-700 ring-1 ring-blue-100 dark:bg-blue-900/30 dark:text-blue-100 dark:ring-blue-800/60',
  inputFocus:
    'focus:border-blue-400 focus:ring-2 focus:ring-blue-200 dark:focus:border-blue-500 dark:focus:ring-blue-900',
  primaryButton: BLUE_ACTION,
  /**
   * A SERMON ALREADY GROWN OUT OF THIS NOTE, listed in the note's own side panel.
   *
   * Two steps lighter than the nav pill it replaced. The column is 232px wide, so two
   * saturated blue plates stacked on top of each other read as a wall, and — worse — the
   * saturated border left hover nowhere to go. Here the resting row is a SURFACE and the
   * strong blue belongs to hover and focus, so pointing at a row visibly does something.
   */
  builtRow:
    'border-blue-200 bg-blue-50 hover:border-blue-500 hover:bg-blue-100 dark:border-blue-500/40 dark:bg-blue-950/40 dark:hover:border-blue-400 dark:hover:bg-blue-900/40',
  /** The sermon's name — the row's whole point, so it gets the full width and two lines. */
  builtRowTitle: 'text-blue-700 dark:text-blue-200',
  /** Verse and date, one step back: they identify the row, they are not what you read. */
  builtRowMeta: SUBTLE_CAPTION,
  /** How many, next to the heading — so the count is legible without counting rows. */
  builtCount: 'bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-200',
  /** The opener on the note: a dashed pill reads as "add one here". */
  openerButton:
    'border-dashed border-blue-300 text-blue-700 hover:border-blue-400 hover:bg-blue-50 dark:border-blue-500/50 dark:text-blue-200 dark:hover:bg-blue-900/20',
  /**
   * The «+» in the heading of the note's sermons section, at the top of its side panel (the owner, 2026-11-30, board
   * «Проповеди из заметки — наверх», variant C): the door to a new sermon without a full-width button under the list.
   */
  headingAdd: 'text-blue-600 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-900/40',
  /** The same heading while no sermon is built on the note: one quiet grey line, so an empty section does not call out. */
  quietHeading: SUBTLE_CAPTION,
  stepDone: TEXT_BLUE_ACCENT,
  stepRunning: 'text-blue-600 dark:text-blue-300',
  stepPending: 'text-gray-300 dark:text-gray-600',
  stepError: 'text-red-600 dark:text-red-400',
  expectation: 'bg-blue-50/70 text-blue-800 dark:bg-blue-900/20 dark:text-blue-100',
  /**
   * The rule above the folded-open explanation. Not `border-current`: the block's text is
   * dark blue in light and near-white in dark, so one opacity gives a whisper on one
   * theme and a bright bar on the other.
   */
  expectationDivider: 'border-blue-200/80 dark:border-blue-400/20',
} as const;

export type NavItemThemeKey = keyof typeof NAV_ITEM_THEMES;

export const getNavItemTheme = (key?: NavItemThemeKey) => NAV_ITEM_THEMES[key ?? 'default'];

// Helper function to get standard button/section styling
export function getSectionStyling(section: 'introduction' | 'mainPart' | 'conclusion') {
  const colors = SERMON_SECTION_COLORS[section];
  return {
    headerBg: `${colors.bg} dark:${colors.darkBg}`,
    headerHover: `${colors.hover} dark:${colors.darkHover}`,
    border: `${colors.border} dark:${colors.darkBorder}`,
    dragBg: `${colors.bg.split('-')[1] === 'amber' ? 'bg-amber-200 dark:bg-amber-700' : 
            colors.bg.split('-')[1] === 'blue' ? 'bg-blue-200 dark:bg-blue-700' : 
            'bg-green-200 dark:bg-green-700'}`,
    // Construct badge classes carefully
    badge: `${colors.bg.split('-')[1] === 'amber' ? 'bg-amber-100 text-amber-800 dark:bg-amber-800 dark:text-amber-200' : 
            colors.bg.split('-')[1] === 'blue' ? 'bg-blue-100 text-blue-800 dark:bg-blue-800 dark:text-blue-200' : 
            'bg-green-100 text-green-800 dark:bg-green-800 dark:text-green-200'}`
  };
}

// Helper function to get tag styling
export function getTagStyling(section: 'introduction' | 'mainPart' | 'conclusion') {
  const colors = SERMON_SECTION_COLORS[section];
  return {
    // Use a slightly transparent dark background for chips to reduce visual weight
    bg: `${colors.bg} dark:${colors.darkBg.split('/')[0]}/60`,
    text: `${colors.text} dark:${colors.darkText}`
  };
}

// Helper function to get Focus mode button colors
const FOCUS_BUTTONS = {
  introduction: { bg: 'bg-amber-700', hover: 'hover:bg-amber-800', text: TEXT_WHITE },
  mainPart: { bg: BLUE_BACKGROUND, hover: BLUE_HOVER, text: TEXT_WHITE },
  conclusion: { bg: 'bg-green-700', hover: 'hover:bg-green-800', text: TEXT_WHITE },
} as const;
export const getFocusModeButtonColors = (section: keyof typeof FOCUS_BUTTONS) => FOCUS_BUTTONS[section];

/**
 * THE CHIP — one pill, every screen.
 *
 * A chip is a short label sitting on a soft plate: a Scripture reference, a tag, a
 * filter, a count. Before this table every screen spelled its own — the Scripture badge
 * on a study note was `text-xs` with no border, the tag beside it `text-sm` with one, and
 * the two sat in the same column looking like two different controls. The shape now lives
 * in `components/ui/Chip.tsx` and the colour lives here, so a palette change reaches
 * every pill at once instead of leaving the forgotten ones behind.
 *
 * Tones follow the app's category colours (see the dashboard system): sermons are blue,
 * series violet, studies emerald, groups amber, prayer rose, calendar cyan. `neutral` is
 * for chips that carry no category — counts, generic labels — and `custom` exists for the
 * one family that cannot be a token at all: thought tags the preacher colours by hand,
 * which arrive as an inline `style` and only borrow the shell.
 *
 * FULL CLASS STRINGS ONLY. Tailwind's JIT reads source text; `bg-${name}-100` compiles to
 * nothing, and the chip silently loses its plate.
 */
/**
 * The three cards of the pastor's plane (`/care`). Colour belongs to the CARD, never to the
 * single section inside it: a card says what kind of thing it holds — the people you carry,
 * the ministry you perform, what rests on you personally — and twelve differently coloured
 * lines would turn one surface into twelve competing cards.
 *
 * `edge` exists because a wash alone disappears: on white the card had no boundary at all,
 * and in the dark theme the card, the panel inside it and the page behind it were three
 * shades of nearly the same black. Every surface here draws its own border.
 *
 * These are deliberately NOT the six category colours of the dashboard (sermons blue,
 * groups amber, and so on). A room here is not a sermon and not a group; reusing those
 * hues would claim a link that does not exist. Indigo, emerald and rose are the plane's
 * own, and rose is kept for the pastor's own card because the section itself is the heart.
 *
 * FULL CLASS STRINGS ONLY. Tailwind's JIT reads source text; `bg-${name}-50` compiles to
 * nothing and the card silently loses its wash.
 */
export const CARE_CARD_TONES = {
  indigo: {
    wash: 'bg-indigo-50/80 dark:bg-indigo-950/30',
    edge: 'border-indigo-200/60 dark:border-indigo-900/60',
    title: 'text-indigo-700 dark:text-indigo-300',
    hint: 'text-indigo-600/90 dark:text-indigo-300/75',
    icon: 'text-indigo-600 dark:text-indigo-300',
    count: 'text-indigo-700 dark:text-indigo-300',
    rowHover: 'hover:bg-indigo-50 dark:hover:bg-indigo-950/40',
    rowTitleHover: 'group-hover:text-indigo-700 dark:group-hover:text-indigo-300',
    focus: 'focus-visible:ring-indigo-500/40',
  },
  emerald: {
    /**
     * `emerald-50` at full strength read as the loudest of the three — the same lightness
     * on paper, but a far more saturated hue, so the middle card shouted. Thinned to 60% it
     * sits level with indigo and rose; the ink stays emerald, so the card keeps its identity.
     */
    wash: 'bg-emerald-50/60 dark:bg-emerald-950/25',
    edge: 'border-emerald-200/60 dark:border-emerald-900/50',
    title: 'text-emerald-700 dark:text-emerald-300',
    hint: 'text-emerald-700/80 dark:text-emerald-300/75',
    icon: 'text-emerald-700 dark:text-emerald-300',
    count: 'text-emerald-700 dark:text-emerald-300',
    rowHover: 'hover:bg-emerald-50/80 dark:hover:bg-emerald-950/40',
    rowTitleHover: 'group-hover:text-emerald-700 dark:group-hover:text-emerald-300',
    focus: 'focus-visible:ring-emerald-500/40',
  },
  rose: {
    wash: 'bg-rose-50/80 dark:bg-rose-950/30',
    edge: 'border-rose-200/60 dark:border-rose-900/50',
    title: 'text-rose-700 dark:text-rose-300',
    hint: 'text-rose-600/80 dark:text-rose-300/75',
    icon: 'text-rose-700 dark:text-rose-300',
    count: 'text-rose-700 dark:text-rose-300',
    rowHover: 'hover:bg-rose-50 dark:hover:bg-rose-950/40',
    rowTitleHover: 'group-hover:text-rose-700 dark:group-hover:text-rose-300',
    focus: 'focus-visible:ring-rose-500/40',
  },
} as const;

export type CareCardTone = keyof typeof CARE_CARD_TONES;

/**
 * Each chip colour in its states. `outline` is the same chip without its plate — a ring in the tone instead — and
 * `count` the colour of a number the chip carries after its label: a note's tag another note also carries shows how
 * many (`count`), a tag of this note only is outlined (the owner, 2026-11-30, board «Теги заметки — где ещё»).
 */
/**
 * The words taken from a verse for a search, each with a colour of its own (the owner, 2026-12-20: «мне нравится, когда разные
 * цвета есть»): on its chip, under it in every found verse, and under the finger as it is taken (`::highlight(bible-word-taken-…)`
 * in `globals.css`, the same order). Dark letters on the full colour hold 4.5:1 in both themes. Rose is left out: it is the
 * colour of the words of Christ. A sixth word begins the colours again.
 */
export const FOUND_WORD_TONES = [
  { chip: 'bg-amber-400 text-gray-950 hover:bg-amber-300', dot: 'bg-amber-400', line: 'decoration-amber-500 dark:decoration-amber-400', near: 'border-amber-600 dark:border-amber-400' },
  { chip: 'bg-sky-400 text-gray-950 hover:bg-sky-300', dot: 'bg-sky-400', line: 'decoration-sky-500 dark:decoration-sky-400', near: 'border-sky-600 dark:border-sky-400' },
  { chip: 'bg-emerald-400 text-gray-950 hover:bg-emerald-300', dot: 'bg-emerald-400', line: 'decoration-emerald-500 dark:decoration-emerald-400', near: 'border-emerald-600 dark:border-emerald-400' },
  { chip: 'bg-fuchsia-400 text-gray-950 hover:bg-fuchsia-300', dot: 'bg-fuchsia-400', line: 'decoration-fuchsia-500 dark:decoration-fuchsia-400', near: 'border-fuchsia-600 dark:border-fuchsia-400' },
  { chip: 'bg-orange-400 text-gray-950 hover:bg-orange-300', dot: 'bg-orange-400', line: 'decoration-orange-500 dark:decoration-orange-400', near: 'border-orange-600 dark:border-orange-400' },
] as const;
export const foundWordTone = (word: number) => FOUND_WORD_TONES[word % FOUND_WORD_TONES.length];

export const CHIP_TONES = {
  emerald: {
    base: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
    hover: 'hover:bg-emerald-200 dark:hover:bg-emerald-800/60',
    selected: 'bg-emerald-200 text-emerald-900 ring-2 ring-emerald-500 dark:bg-emerald-800 dark:text-emerald-100',
    remove: 'hover:bg-emerald-300 dark:hover:bg-emerald-700',
    outline: 'bg-transparent text-emerald-700 ring-1 ring-inset ring-emerald-300 dark:text-emerald-300 dark:ring-emerald-700',
    outlineHover: 'hover:bg-emerald-50 dark:hover:bg-emerald-900/40',
    count: 'text-emerald-700 dark:text-emerald-400',
  },
  blue: {
    base: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200',
    hover: 'hover:bg-blue-200 dark:hover:bg-blue-800/60',
    selected: 'bg-blue-200 text-blue-900 ring-2 ring-blue-500 dark:bg-blue-800 dark:text-blue-100',
    remove: 'hover:bg-blue-300 dark:hover:bg-blue-700',
    outline: 'bg-transparent text-blue-700 ring-1 ring-inset ring-blue-300 dark:text-blue-300 dark:ring-blue-700',
    outlineHover: 'hover:bg-blue-50 dark:hover:bg-blue-900/40',
    count: 'text-blue-700 dark:text-blue-400',
  },
  violet: {
    base: 'bg-violet-100 text-violet-800 dark:bg-violet-900/50 dark:text-violet-200',
    hover: 'hover:bg-violet-200 dark:hover:bg-violet-800/60',
    selected: 'bg-violet-200 text-violet-900 ring-2 ring-violet-500 dark:bg-violet-800 dark:text-violet-100',
    remove: 'hover:bg-violet-300 dark:hover:bg-violet-700',
    outline: 'bg-transparent text-violet-700 ring-1 ring-inset ring-violet-300 dark:text-violet-300 dark:ring-violet-700',
    outlineHover: 'hover:bg-violet-50 dark:hover:bg-violet-900/40',
    count: 'text-violet-700 dark:text-violet-400',
  },
  amber: {
    base: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
    hover: 'hover:bg-amber-200 dark:hover:bg-amber-800/60',
    selected: 'bg-amber-200 text-amber-900 ring-2 ring-amber-500 dark:bg-amber-800 dark:text-amber-100',
    remove: 'hover:bg-amber-300 dark:hover:bg-amber-700',
    outline: 'bg-transparent text-amber-700 ring-1 ring-inset ring-amber-300 dark:text-amber-300 dark:ring-amber-700',
    outlineHover: 'hover:bg-amber-50 dark:hover:bg-amber-900/40',
    count: 'text-amber-700 dark:text-amber-400',
  },
  rose: {
    base: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
    hover: 'hover:bg-rose-200 dark:hover:bg-rose-800/60',
    selected: 'bg-rose-200 text-rose-900 ring-2 ring-rose-500 dark:bg-rose-800 dark:text-rose-100',
    remove: 'hover:bg-rose-300 dark:hover:bg-rose-700',
    outline: 'bg-transparent text-rose-700 ring-1 ring-inset ring-rose-300 dark:text-rose-300 dark:ring-rose-700',
    outlineHover: 'hover:bg-rose-50 dark:hover:bg-rose-900/40',
    count: 'text-rose-700 dark:text-rose-400',
  },
  cyan: {
    base: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/50 dark:text-cyan-200',
    hover: 'hover:bg-cyan-200 dark:hover:bg-cyan-800/60',
    selected: 'bg-cyan-200 text-cyan-900 ring-2 ring-cyan-500 dark:bg-cyan-800 dark:text-cyan-100',
    remove: 'hover:bg-cyan-300 dark:hover:bg-cyan-700',
    outline: 'bg-transparent text-cyan-700 ring-1 ring-inset ring-cyan-300 dark:text-cyan-300 dark:ring-cyan-700',
    outlineHover: 'hover:bg-cyan-50 dark:hover:bg-cyan-900/40',
    count: 'text-cyan-700 dark:text-cyan-400',
  },
  indigo: {
    base: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200',
    hover: 'hover:bg-indigo-200 dark:hover:bg-indigo-800/60',
    selected: 'bg-indigo-200 text-indigo-900 ring-2 ring-indigo-500 dark:bg-indigo-800 dark:text-indigo-100',
    remove: 'hover:bg-indigo-300 dark:hover:bg-indigo-700',
    outline: 'bg-transparent text-indigo-700 ring-1 ring-inset ring-indigo-300 dark:text-indigo-300 dark:ring-indigo-700',
    outlineHover: 'hover:bg-indigo-50 dark:hover:bg-indigo-900/40',
    count: 'text-indigo-700 dark:text-indigo-400',
  },
  neutral: {
    base: 'bg-gray-100 text-gray-700 dark:bg-gray-700/60 dark:text-gray-200',
    hover: 'hover:bg-gray-200 dark:hover:bg-gray-600/60',
    selected: 'bg-gray-200 text-gray-900 ring-2 ring-gray-400 dark:bg-gray-600 dark:text-gray-50',
    remove: 'hover:bg-gray-300 dark:hover:bg-gray-500',
    outline: 'bg-transparent text-gray-700 ring-1 ring-inset ring-gray-300 dark:text-gray-300 dark:ring-gray-600',
    outlineHover: 'hover:bg-gray-50 dark:hover:bg-gray-700/40',
    count: 'text-gray-500 dark:text-gray-400',
  },
  /**
   * The plate comes from an inline `style`, so the tone contributes no colour of its own —
   * only the states that must still be visible on an arbitrary background.
   */
  custom: {
    base: '',
    hover: 'hover:brightness-95 dark:hover:brightness-110',
    selected: 'ring-2 ring-gray-900/30 dark:ring-white/40',
    remove: 'hover:bg-black/10 dark:hover:bg-white/20',
    outline: 'bg-transparent ring-1 ring-inset ring-current',
    outlineHover: 'hover:brightness-95 dark:hover:brightness-110',
    count: 'opacity-80',
  },
} as const;

export type ChipTone = keyof typeof CHIP_TONES;

/**
 * The Bible's lists of books: the parts of a group (the Historical: into the land · the kings · exile and return), each in
 * its colour and framed by a border of it, in this order — the app's own colours, blue first; green's border is a step darker, as light as -400 is it barely shows (owner, 2026-11-21, canvas
 * «Библия — группы книг», board «Итог»). `chip` is a book's button at rest, its hover included; `selected` the open
 * book and a book whose window is open — lit in its own part's colour, not the app's indigo (owner, same day); `fill`
 * the colour a hold rises in; `swatch` the square beside the part in «?». -700 under white text: 5:1 and more for every
 * hue, where green-600 and amber-600 fall under 4.5:1. A group of one part keeps the plain chip and the indigo.
 */
export const BOOK_PART_TONES = [
  {
    chip: 'border-blue-400 bg-blue-100 text-gray-800 hover:bg-blue-200 dark:border-blue-400/60 dark:bg-blue-500/15 dark:text-gray-100 dark:hover:bg-blue-500/25',
    swatch: 'border-blue-400 bg-blue-100 dark:border-blue-400/60 dark:bg-blue-500/15',
    selected: 'border-blue-500 bg-blue-700 text-white',
    fill: 'bg-blue-700',
  },
  {
    chip: 'border-green-500 bg-green-100 text-gray-800 hover:bg-green-200 dark:border-green-400/60 dark:bg-green-500/15 dark:text-gray-100 dark:hover:bg-green-500/25',
    swatch: 'border-green-500 bg-green-100 dark:border-green-400/60 dark:bg-green-500/15',
    selected: 'border-green-500 bg-green-700 text-white',
    fill: 'bg-green-700',
  },
  {
    chip: 'border-amber-400 bg-amber-100 text-gray-800 hover:bg-amber-200 dark:border-amber-400/60 dark:bg-amber-500/15 dark:text-gray-100 dark:hover:bg-amber-500/25',
    swatch: 'border-amber-400 bg-amber-100 dark:border-amber-400/60 dark:bg-amber-500/15',
    selected: 'border-amber-500 bg-amber-700 text-white',
    fill: 'bg-amber-700',
  },
  {
    chip: 'border-rose-400 bg-rose-100 text-gray-800 hover:bg-rose-200 dark:border-rose-400/60 dark:bg-rose-500/15 dark:text-gray-100 dark:hover:bg-rose-500/25',
    swatch: 'border-rose-400 bg-rose-100 dark:border-rose-400/60 dark:bg-rose-500/15',
    selected: 'border-rose-500 bg-rose-700 text-white',
    fill: 'bg-rose-700',
  },
  {
    chip: 'border-purple-400 bg-purple-100 text-gray-800 hover:bg-purple-200 dark:border-purple-400/60 dark:bg-purple-500/15 dark:text-gray-100 dark:hover:bg-purple-500/25',
    swatch: 'border-purple-400 bg-purple-100 dark:border-purple-400/60 dark:bg-purple-500/15',
    selected: 'border-purple-500 bg-purple-700 text-white',
    fill: 'bg-purple-700',
  },
] as const;

/**
 * Studies' main action — its emerald, dark enough for white words: 5.5:1, where emerald-600 gave 3.77:1 under the 4.5:1 of
 * WCAG AA (Codex UX review, 04.11). Every Studies button that adds or confirms takes it from here.
 */
export const STUDIES_ACTION = EMERALD_ACTION;

/**
 * Sermons' primary action — the blue of Sermons on the home dashboard and navigation
 * (`bg-blue-600` with white text is 5.17:1, above WCAG AA 4.5:1). Shared styling for
 * primary sermon creation actions (`AddSermonModal`, `NOTE_TO_SERMON_COLORS.primaryButton`).
 */
export const SERMON_ACTION = BLUE_ACTION;

/** Shared presentation for entity forms; callers retain their own write contracts. */
export const FORM_COLORS = {
  field: 'border-gray-200 bg-white focus:border-blue-400 focus:ring-blue-100 dark:border-gray-700 dark:bg-gray-800 dark:text-white dark:focus:border-blue-500 dark:focus:ring-blue-900/40',
  blue: { gradient: 'from-blue-600 via-indigo-600 to-sky-500', action: 'bg-blue-600 hover:bg-blue-700' },
  emerald: { gradient: 'from-emerald-600 via-cyan-600 to-blue-600', action: `${EMERALD_BACKGROUND} ${EMERALD_HOVER}` },
  rose: { gradient: 'from-rose-500 via-pink-500 to-rose-400', action: 'bg-rose-600 hover:bg-rose-700' },
} as const;

export const SERIES_COLOR_PRESETS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#6B7280', '#000000'] as const;

/**
 * A link of meaning in a passage's analysis (case 2026-10-12-block-diagram, 3.41): its arrow, its flag at the end of a
 * line, the ring round its two words and its swatch in the link's menu — one colour each, darker on white, lighter on dark.
 */
export const ANALYSIS_RELATION_TONES = {
  amber: { stroke: 'stroke-amber-600 dark:stroke-amber-400', text: 'text-amber-700 dark:text-amber-300', edge: 'border-l-amber-500', tint: 'bg-amber-100 dark:bg-amber-500/20', ring: 'ring-amber-500', swatch: 'bg-amber-500' },
  teal: { stroke: 'stroke-teal-600 dark:stroke-teal-400', text: 'text-teal-700 dark:text-teal-300', edge: 'border-l-teal-500', tint: 'bg-teal-100 dark:bg-teal-500/20', ring: 'ring-teal-500', swatch: 'bg-teal-500' },
  pink: { stroke: 'stroke-pink-600 dark:stroke-pink-400', text: 'text-pink-700 dark:text-pink-300', edge: 'border-l-pink-500', tint: 'bg-pink-100 dark:bg-pink-500/20', ring: 'ring-pink-500', swatch: 'bg-pink-500' },
  sky: { stroke: 'stroke-sky-600 dark:stroke-sky-400', text: 'text-sky-700 dark:text-sky-300', edge: 'border-l-sky-500', tint: 'bg-sky-100 dark:bg-sky-500/20', ring: 'ring-sky-500', swatch: 'bg-sky-500' },
  lime: { stroke: 'stroke-lime-600 dark:stroke-lime-400', text: 'text-lime-700 dark:text-lime-300', edge: 'border-l-lime-500', tint: 'bg-lime-100 dark:bg-lime-500/20', ring: 'ring-lime-500', swatch: 'bg-lime-500' },
  violet: { stroke: 'stroke-violet-600 dark:stroke-purple-400', text: 'text-violet-700 dark:text-purple-300', edge: 'border-l-violet-500', tint: 'bg-violet-100 dark:bg-violet-500/20', ring: 'ring-violet-500', swatch: 'bg-violet-500' },
} as const;

/**
 * A door to another place wears that place's colour on a pale plate: the Bible's indigo as in the menu, analyses' violet as
 * their tab (the owner chose «бледная заливка», 04.11). The Bible's door was first spelled in the verse sheet's «Открыть в
 * Библии»; every door to the Bible takes it from here, with the Bible's own sign (`BibleIcon`).
 */
export const PLACE_DOOR_TONES = {
  bible: 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-900/50',
  analyses: 'border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100 dark:border-violet-500/40 dark:bg-violet-950/40 dark:text-violet-300 dark:hover:bg-violet-900/50',
} as const;
