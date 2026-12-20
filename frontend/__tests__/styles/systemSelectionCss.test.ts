/**
 * @jest-environment node
 */
import postcss, { type AtRule } from 'postcss';
import tailwindcss from 'tailwindcss';

import { TEXT_UNSELECTABLE, TEXT_UNSELECTABLE_BY_TOUCH, UNSELECTABLE, WORD_FOR_THE_SYSTEM } from '@/utils/systemSelection';

import config from '../../tailwind.config';

/** The stylesheet Tailwind builds for these classes; the project's CSS build adds no vendor prefixes to it. */
async function cssOf(classes: string): Promise<string> {
  const result = await postcss([
    tailwindcss({ ...config, safelist: [], content: [{ raw: `<div class="${classes}"></div>`, extension: 'html' }] }),
  ]).process('@tailwind utilities;', { from: undefined });
  return result.css;
}

// Safari before 27.3 hears only `-webkit-user-select`: with `select-none` alone, iPadOS selected the label of a held button and
// the word flashed as the place opened (simulator, 2026-12-19: 3 of 6 chapter holds).
describe('what the stylesheet says to Safari about selection', () => {
  it('makes a held button unselectable by the prefixed property and by the plain one', async () => {
    const css = await cssOf(UNSELECTABLE);
    expect(css).toMatch(/-webkit-user-select:\s*none/);
    expect(css).toMatch(/[^-]user-select:\s*none/);
  });

  // WebKit 627.1.12 hears the plain property and paints no highlight on unselectable words; `font: -apple-system-body` is
  // understood by WebKit on Apple's systems alone (asked of it and of Chrome 156 and 159, 2026-12-20).
  it.each([
    ['while verses are chosen', TEXT_UNSELECTABLE, ['@supports not (font:-apple-system-body)']],
    ['on a touch screen', TEXT_UNSELECTABLE_BY_TOUCH, ['@supports not (font:-apple-system-body)', '@media (hover:none)']],
  ])('keeps the Bible\'s text selectable for Safari %s, and for no other browser', async (_, classes, conditions) => {
    const root = postcss.parse(await cssOf(classes));
    const around: string[][] = [];
    root.walkDecls(/user-select$/, (declaration) => {
      expect([declaration.prop, declaration.value]).toEqual(['user-select', 'none']);
      const rules: string[] = [];
      for (let at = declaration.parent?.parent; at && at.type === 'atrule'; at = at.parent) rules.push(`@${(at as AtRule).name} ${(at as AtRule).params}`);
      around.push(rules);
    });
    expect(around).toEqual([conditions]);
  });

  it('keeps the word for the system selectable, invisible and off the screen', async () => {
    const css = await cssOf(WORD_FOR_THE_SYSTEM);
    expect(css).toMatch(/-webkit-user-select:\s*text/);
    expect(css).toMatch(/[^-]user-select:\s*text/);
    expect(css).toMatch(/position:\s*fixed/);
    expect(css).toMatch(/left:\s*-50px/);
    expect(css).toMatch(/top:\s*-50px/);
    expect(css).toMatch(/opacity:\s*0/);
  });
});
