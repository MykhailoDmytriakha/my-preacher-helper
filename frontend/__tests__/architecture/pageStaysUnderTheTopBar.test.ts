/** @jest-environment node */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * A PAGE GOES UNDER THE APP'S TOP BAR WHEN IT SCROLLS. The bar stands at `z-40` (`DashboardNav`). A part of the page at the same level wins over it,
 * because it comes later in the markup, and lies across the menu (the owner's screenshot of the sermons list, 2026-12-27). A row that must cover the
 * cards below it takes `z-30`. A window over the whole app is `fixed` or a `Dialog`, and is not a part of the page.
 */
const BAR = 40;
const root = join(__dirname, '../..');
const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
  ? entry.name === '__tests__' ? [] : files(join(folder, entry.name)) : entry.name.endsWith('.tsx') ? [join(folder, entry.name)] : []);

/** The class texts of elements that scroll with the page (`relative`, `sticky`) at the bar's level or above. */
const overTheBar = (source: string): string[] => source.split('\n').filter(line => !/<Dialog\b/.test(line)).flatMap(line =>
  (line.match(/"[^"]*"|'[^']*'|`[^`]*`/g) ?? []).filter(text => {
    if (text.includes('${TOP_BAR_SURFACE}')) return false; // a top bar itself
    const classes = text.split(/[\s"'`]+/);
    const level = classes.map(name => /^z-(?:\[(\d+)\]|(\d+))$/.exec(name)).find(Boolean);
    return Boolean(level) && Number(level?.[1] ?? level?.[2]) >= BAR && classes.some(name => name === 'relative' || name === 'sticky');
  }));

/** The landing page's own bar: glass, so it is not known by the surface every other top bar has. */
const LANDING = 'app/components/landing/LandingHeader.tsx';

it('tells a row of the page from a window over the app', () => {
  expect(overTheBar('<div className="relative z-40 mb-3">')).toHaveLength(1);
  expect(overTheBar('<div className={`sticky top-16 z-[41]`}>')).toHaveLength(1);
  expect(overTheBar('<div className="relative z-30 mb-3">')).toEqual([]);
  expect(overTheBar('<div className="fixed inset-0 z-50">')).toEqual([]);
  expect(overTheBar('<nav className={`sticky top-0 z-40 ${TOP_BAR_SURFACE}`}>')).toEqual([]);
  expect(overTheBar('<Dialog open className="relative z-50">')).toEqual([]);
});

it('no part of a page stands at the level of the top bar', () => {
  const found = files(join(root, 'app')).flatMap(file => {
    const name = relative(root, file);
    return name === LANDING ? [] : overTheBar(readFileSync(file, 'utf8')).map(text => `${name}: ${text.slice(0, 120)}`);
  });
  expect(found).toEqual([]);
});

it('the top bar stands at the level this rule counts from', () => {
  expect(readFileSync(join(root, 'app/components/navigation/DashboardNav.tsx'), 'utf8')).toMatch(new RegExp(`<nav className=\\{\`sticky top-0 z-${BAR} `));
});
