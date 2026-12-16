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
    expect(strip).toHaveClass('fixed', 'inset-x-0', 'top-0', 'h-3', '[mask-image:linear-gradient(transparent,transparent)]');
    expect(strip).toHaveClass(...TOP_BAR_SURFACE.split(' '));
    // Any of these would hide the strip from WebKit as well as from the eye.
    expect(strip.className).not.toMatch(/backdrop-|invisible|opacity-|clip-path/);
  });

  it('stands above the bars, takes no press, says nothing, and only in the installed app', () => {
    const { container } = render(<ClockStrip />);
    expect(container.firstElementChild).toHaveClass('z-[61]', 'pointer-events-none', 'hidden', '[@media(display-mode:standalone)]:block');
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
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
