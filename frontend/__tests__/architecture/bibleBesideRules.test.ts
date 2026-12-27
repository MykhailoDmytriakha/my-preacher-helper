import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * THE RULES OF THE BIBLE BESIDE A PAGE. Each stands for a class of errors the owner met on his iPad on 2026-12-26: a page scrolled from the
 * other half, a sticker that jumped back, a side forgotten by a reload, a search and a history lost. The recipe is
 * `.howto/put-something-beside-a-page.md`; the same rules on the screen, in every state, are asked by `stand/live/inv.cjs` of its case.
 */
const FRONTEND = join(__dirname, '..', '..');
const APP = join(FRONTEND, 'app');
const read = (name: string) => readFileSync(join(APP, name), 'utf8');
/** Comments say what is not to be done, too. */
const codeOf = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const sources = (readdirSync(APP, { recursive: true }) as string[])
  .filter((name) => /\.tsx?$/.test(name) && !/__tests__|\.test\./.test(name))
  .map((name) => ({ name, code: codeOf(read(name)) }));
const using = (what: RegExp) => sources.filter(({ code }) => what.test(code)).map(({ name }) => name).sort();
const BESIDE = 'components/bible/beside/';
const besideFiles = sources.filter(({ name }) => name.startsWith(BESIDE));
const count = (code: string, what: RegExp) => (code.match(what) ?? []).length;

describe('1 · each half scrolls by itself', () => {
  it('the page stops at its edge while the Bible is beside it', () => {
    expect(readFileSync(join(APP, 'globals.css'), 'utf8')).toMatch(/\[data-page-under\]\s*\{[^}]*overscroll-behavior:\s*none/);
  });
  it('the frame keeps its scrolls and its touches from its first line on', () => {
    expect(read(`${BESIDE}BesideChrome.tsx`)).toMatch(/\nif \(insideBeside\(\)\) \{\n\s+keepScrollInFrame\(\);\n\s+keepTouchInFrame\(\);\n\}/);
  });
  it('nobody scrolls the window around the frame', () => {
    expect(using(/\b(?:window\.)?(?:parent|top)\.(?:scroll|scrollTo|scrollBy)\b|\bparent\.document\b/)).toEqual([]);
  });
});

describe('2 · what hangs on the bar hangs there by markup', () => {
  it('the ribbon is a child of the app’s bar and takes its height from it, except over a window of the page', () => {
    const sticker = read(`${BESIDE}BibleSticker.tsx`);
    expect(sticker).toMatch(/createPortal\([\s\S]*\boverWindow \? document\.body : bar,\s*\)/);
    expect(sticker).toMatch(/top: shape === 'top' && !overWindow \? undefined/);
    expect(read(`${BESIDE}BibleSticker.module.css`)).toMatch(/\[data-sticker="top"\]\s*\{\s*position: absolute; top: calc\(100%/);
  });
  it('a measure taken on scroll waits for Safari’s spring', () => {
    const measuring = besideFiles.filter(({ code }) => /addEventListener\('scroll'/.test(code));
    expect(measuring.length).toBeGreaterThan(0);
    expect(measuring.filter(({ code }) => !/\binPageSpring\(\)/.test(code)).map(({ name }) => name)).toEqual([]);
  });
});

describe('3 · one place for the state', () => {
  it('the side, the width, the sticker and whether it is open are kept by one module', () => {
    expect(using(/['"`]bible:beside(?:-open)?['"`]/)).toEqual([`${BESIDE}besideStore.ts`]);
  });
  it('what stands beside the page is said by one component, and marked by one module', () => {
    expect(using(/\bsetPageInsets\(/)).toEqual([`${BESIDE}BibleBeside.tsx`, 'utils/pageWidth.ts']);
    expect(using(/(?:=|\() ?['"`]data-page-under['"`]/)).toEqual(['utils/pageWidth.ts']);
  });
  it('the live search is kept by one module and told by the line and its reader alone', () => {
    expect(using(/['"`]live['"`]/).filter((name) => name.startsWith('components/bible/search/'))).toEqual(['components/bible/search/liveSearch.ts', 'components/bible/search/overReload.ts']);
    expect(using(/\bleaveSearch\(/)).toEqual(['components/bible/search/liveSearch.ts', 'components/bible/search/useLineOverReload.ts']);
  });
  it('the search kept over a reload goes through one module', () => {
    expect(using(/bible:search-now/)).toEqual(['components/bible/search/overReload.ts']);
  });
});

describe('the page under a window', () => {
  // A second way to hold it would move the text again (SYNC-20261227-sticky-line-leaves-under-a-window).
  it('is held by one module', () => {
    expect(using(/\bbody\.style\.(?:position|overflow|top)\s*=(?!=)/)).toEqual(['hooks/useScrollLock.ts']);
  });
  it('the Bible coming beside it does not take the cursor', () => {
    expect(read('components/bible/BibleBookList.tsx')).toMatch(/autoFocus=\{wide && !insideBeside\(\)\}/);
  });
});

describe('4 · one owner opens and closes, and leaves nothing behind', () => {
  it('is opened and closed by one component', () => {
    expect(using(/\bsetBesideOpen\(/)).toEqual([`${BESIDE}BibleBeside.tsx`, `${BESIDE}besideStore.ts`]);
  });
  /** Set once in the life of the frame's document, and gone with it. */
  const FOR_LIFE = [`${BESIDE}frameTouch.ts`];
  const living = sources.filter(({ name }) => (name.startsWith(BESIDE) && !FOR_LIFE.includes(name))
    || ['components/bible/useSheetPull.ts', 'components/bible/search/useLineOverReload.ts'].includes(name));
  it.each([
    ['a listener', /\baddEventListener\(/g, /\bremoveEventListener\(/g],
    ['an observer', /\bnew (?:Resize|Mutation|Intersection)Observer\(/g, /\.disconnect\(\)/g],
    ['an interval', /\bsetInterval\(/g, /\bclearInterval\(/g],
  ])('%s set is taken away', (_what, set, taken) => {
    expect(living.filter(({ code }) => count(code, set) > count(code, taken)).map(({ name }) => name)).toEqual([]);
  });
});

describe('5 · a measure belongs to what it was taken for', () => {
  it('the sticker’s place says whose it is', () => {
    expect(read(`${BESIDE}BibleSticker.tsx`)).toMatch(/found\.of !== of/);
  });
  /**
   * Whoever asks how wide the page is asks `utils/pageWidth.ts` (`useMediaQuery`, `pageMatches`, `pageInsetsFor`): the window is wider than a
   * page with the Bible beside it. These ask for the window itself.
   */
  const OF_THE_WINDOW: Record<string, string> = {
    'components/audio-recorder/useResponsiveRecorderVariant.ts': 'only where there is no matchMedia',
    'components/bible/BiblePicker.tsx': 'whether the window has changed at all',
    [`${BESIDE}BibleBeside.tsx`]: 'the window it divides',
    [`${BESIDE}frameTouch.ts`]: 'how far the frame scrolls',
    'components/bible/verseCopy/VerseMenu.tsx': 'a veil over the whole window',
    'components/navigation/MobileMenu.tsx': 'the menu of the app’s bar, which is the window’s',
    'components/navigation/ModeToggle.tsx': 'its own room is measured beside it',
    'components/navigation/gestures/usePageGestures.ts': 'how far a page leaves the window',
    'components/plan-editor/useOutlinePointDropMotion.ts': 'whether a thing is in sight',
    'components/ui/DatePickerField.tsx': 'less what stands beside (`pageInsetsFor`)',
    'components/ui/Tooltip.tsx': 'less what stands beside (`pageInsetsFor`)',
    'hooks/usePanelPosition.ts': '`panelPlacement.ts` takes away what stands beside',
    'hooks/useScrollLock.ts': 'the scroll bar of the window',
    'utils/appDiagnostics.ts': 'a report about the window',
    'utils/pageWidth.ts': 'the owner of the rule',
    'utils/tooltipPlacement.ts': 'less what stands beside (`pageInsetsFor`)',
    'utils/verseMenuPlacement.ts': 'the part of the window in sight',
    'utils/windowHistoryPosition.client.ts': 'how far the window scrolls',
  };
  it('the page’s width is asked of the page, not of the window', () => {
    expect(using(/\binnerWidth\b/)).toEqual(Object.keys(OF_THE_WINDOW).sort());
  });
  it('those that take away what stands beside do', () => {
    const less = Object.entries(OF_THE_WINDOW).filter(([, why]) => why.startsWith('less what')).map(([name]) => name);
    expect(read('utils/panelPlacement.ts')).toMatch(/\bpageInsetsFor\(panel\)/);
    expect(less.filter((name) => !/\bpageInsetsFor\(|\bbeside\b/.test(codeOf(read(name))))).toEqual([]);
  });
  it('a query about width is asked through the page', () => {
    // A theme, a pointer, a printed page are the same for the page and the window.
    const asked = sources.flatMap(({ name, code }) => [...code.matchAll(/\bmatchMedia(?:\?\.)?\(([^)]*)\)/g)].map(([, query]) => ({ name, query: query.trim() })));
    expect(asked.length).toBeGreaterThan(10);
    expect(asked.filter(({ name, query }) => name !== 'utils/pageWidth.ts' && !/prefers-|display-mode|pointer|hover|THEME_MEDIA_QUERY/.test(query)).map(({ name }) => name)).toEqual([]);
  });
});

/**
 * Safari on the owner's iPad takes a write to `localStorage` and gives the old record back. `utils/localMirror.client.ts` keeps a second copy
 * of every record by standing in `Storage` itself, so `getItem` / `setItem` / `removeItem` / `clear` anywhere in the app are safe as they are.
 * What does not pass there has no copy: a record written as a property, a method taken before the copy stands, another window's storage.
 */
describe('every record of the device has its second copy', () => {
  it('the copy stands before anything else of the page', () => {
    expect(read('layout.tsx')).toMatch(/<body[^<]*>\s*<DeviceMirror \/>/);
    expect(read('components/DeviceMirror.tsx')).toMatch(/\nif \(typeof window !== 'undefined'\) startLocalMirror\(\);/);
  });
  it('nobody writes or reads past it', () => {
    const past = [
      /\blocalStorage\s*(?:\?\.)?\[/,
      /\blocalStorage\??\.(?!getItem\b|setItem\b|removeItem\b|clear\b|key\b|length\b)\w+/,
      /\b(?:contentWindow|parent|top|opener)\??\.localStorage\b/,
      /\{[^}=]*\b(?:getItem|setItem|removeItem)\b[^}=]*\}\s*=\s*(?:window\.)?localStorage\b/,
      /\bObject\.(?:assign|defineProperty)\(\s*(?:window\.)?localStorage\b/,
      /\bdelete\s+(?:window\.)?localStorage\b/,
    ];
    expect(past.flatMap((way) => using(way))).toEqual([]);
  });
  it('nobody else stands in the storage', () => {
    expect(using(/\bStorage\.prototype\b|\bgetPrototypeOf\((?:window\.)?(?:storage|localStorage)\)/)).toEqual(['utils/localMirror.client.ts']);
  });
});
