import { render } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import React from 'react';

import ClockStrip from '@/components/navigation/ClockStrip';
import { TOP_BAR_SURFACE } from '@/utils/themeColors';
import '@testing-library/jest-dom';

const source = (file: string) => fs.readFileSync(path.join(process.cwd(), 'app', file), 'utf8');

/**
 * iPadOS paints the strip with the clock from the fixed bar under it and, once the page was touched, keeps the colour only while
 * that very element stays (WebKit `Page::updateFixedContainerEdges`). jsdom paints nothing, so these hold what WebKit asks for.
 */
describe('ClockStrip', () => {
  it('is what WebKit can take a colour from: fixed, full width, taller than 10 px, opaque — and draws nothing', () => {
    const { container } = render(<ClockStrip />);
    const strip = container.firstElementChild!;
    expect(strip).toHaveClass('fixed', 'top-0', 'h-3', '[mask-image:linear-gradient(transparent,transparent)]');
    expect(strip).toHaveStyle({ left: '0px', right: '0px' });
    expect(strip).toHaveClass(...TOP_BAR_SURFACE.split(' '));
    // Any of these would hide the strip from WebKit as well as from the eye.
    expect(strip.className).not.toMatch(/backdrop-|invisible|opacity-|clip-path/);
  });

  it('takes no press, says nothing, and only in the installed app', () => {
    const { container } = render(<ClockStrip />);
    expect(container.firstElementChild).toHaveClass('pointer-events-none', 'hidden', '[@media(display-mode:standalone)]:block');
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });

  // Loaded with the Bible open beside the page, a strip of half the window is not what WebKit takes the colour from: it took the
  // app's bar, «Preach» took that bar away, and the page smeared through the strip (the owner's iPad, 2026-12-27).
  it('spans the whole window with the Bible beside the page', () => {
    document.documentElement.setAttribute('data-page-under', '64rem');
    try {
      const { container } = render(<><ClockStrip /><div className="fixed inset-x-0" data-testid="other" /></>);
      const css = source('globals.css').replace(/\/\*[\s\S]*?\*\//g, '');
      const rules = [...css.matchAll(/(\[data-page-under\][^{}]*)\{[^{}]*(?:margin|padding|width|left|right)[^{}]*\}/g)].map(([, selector]) => selector.trim());
      const moving = (element: Element) => rules.filter((selector) => element.matches(selector));
      expect(moving(container.lastElementChild!)).not.toEqual([]);
      expect(moving(container.firstElementChild!)).toEqual([]);
    } finally {
      document.documentElement.removeAttribute('data-page-under');
    }
  });

  // Loaded right on a full-screen page (a meeting being led), WebKit would take the colour from that page and lose it on the way out.
  it('lies over everything the app draws', () => {
    const { container } = render(<ClockStrip />);
    expect(container.firstElementChild).toHaveClass('z-[2147483647]');
  });

  it('lives in the root layout, where no screen takes it away', () => {
    expect(source('layout.tsx').match(/<ClockStrip \/>/g)).toHaveLength(1);
  });

  // The strip keeps the first colour it saw, so a bar of another colour would stand under it with a step.
  it.each([
    ['the app bar', 'components/navigation/DashboardNav.tsx', /<nav className=\{`sticky top-0[^`]*`/],
    ['the preaching bar', '(pages)/(private)/sermons/[id]/plan/PlanPreachingView.tsx', /className=\{`[^`]*fixed top-0[^`]*`/],
    ['the timer in it', 'components/PreachingTimer.tsx', /className=\{`preaching-timer [^`]*`/],
  ])('has one colour with %s', (_bar, file, opening) => {
    const classes = source(file).match(opening)?.[0] ?? '';
    expect(classes).toContain('${TOP_BAR_SURFACE}');
    expect(classes).not.toMatch(/bg-gradient|backdrop-|(^|[\s:])bg-(white|gray)/);
  });
});
