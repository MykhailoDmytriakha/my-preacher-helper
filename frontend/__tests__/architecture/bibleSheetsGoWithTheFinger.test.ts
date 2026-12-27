import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * The bar at the top of a sheet says that it can be pulled down. A sheet of the Bible that shows one goes with the finger
 * (`components/bible/useSheetPull.ts`): standing still, it let the finger scroll the page beside it (the owner's iPad, 2026-12-26).
 */
const ROOT = join(process.cwd(), 'app/components/bible');
/** The bar: short, thin, round, in the middle, and told to nobody who listens. */
const BAR = /<(?:div|span)\b[^>]*\bh-1(?:\.5)? w-10\b[^>]*>/g;

const files = (readdirSync(ROOT, { recursive: true }) as string[]).filter((name) => name.endsWith('.tsx'));
const withBar = files.flatMap((name) => {
  const text = readFileSync(join(ROOT, name), 'utf8');
  return (text.match(BAR) ?? []).filter((tag) => tag.includes('rounded-full')).map((tag) => ({ name, tag, text }));
});

it('every sheet of the Bible with a bar is pulled by it', () => {
  expect(withBar.length).toBeGreaterThanOrEqual(4);
  expect(withBar.filter(({ tag, text }) => !/\bref=\{barRef\}/.test(tag) || !/\buseSheetPull\(\w+, barRef,/.test(text)).map(({ name }) => name)).toEqual([]);
});
