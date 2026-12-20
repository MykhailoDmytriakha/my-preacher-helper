/**
 * @jest-environment node
 */
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';

import { UNSELECTABLE, WORD_FOR_THE_SYSTEM } from '@/utils/systemSelection';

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
