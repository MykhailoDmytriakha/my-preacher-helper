/** @jest-environment node */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { SERMON_SECTION_COLORS } from '@/utils/themeColors';

/**
 * WHITE WORDS STAND ON A GROUND DARK ENOUGH TO READ THEM. The owner, 14.12.2026: every button with a pale label gets the darker shade of its own
 * colour. The shades below give white less than 4.5:1 (amber-600 3.2, green-600 3.3, rose-500 3.7, blue-500 3.7), and a label on them fades first
 * in the sun and from a step away. A colour that answers the pointer is a button too, wherever its label is written. The round pictures of the home
 * page are no labels.
 */
const PALE = /(?<![\w-])(dark:)?bg-(?:(?:amber|yellow|orange|green|emerald|teal|cyan|sky)-[3-6]00|(?:rose|red|pink|blue|purple)-[3-5]00|indigo-[34]00|violet-[345]00)(?![\w/-])/;
const PICTURES = ["'bg-emerald-600 text-white'", "'bg-amber-500 text-white'", "'bg-rose-500 text-white'", "'bg-cyan-600 text-white'"];
const root = join(__dirname, '../..');
const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
  ? entry.name === '__tests__' ? [] : files(join(folder, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(folder, entry.name)] : []);

function paleLabels(source: string): string[] {
  return [...source.matchAll(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g)].map(match => match[0]).filter(text => {
    if (/bg-opacity/.test(text)) return false;
    const classes = text.split(/[\s"'`]+/), button = classes.some(name => /^hover:bg-/.test(name)) && !classes.some(name => /^text-(?!white|\[|xs|sm|base|lg|xl|left|center|right)/.test(name));
    const white = classes.includes('text-white') || button, darkWords = classes.some(name => /^dark:text-(?!white)/.test(name));
    return classes.some(name => {
      const pale = PALE.exec(name);
      return pale?.index === 0 && pale[0] === name && (white && !(pale[1] && darkWords));
    });
  });
}

it('no label is white on a pale ground', () => {
  const found = files(join(root, 'app')).flatMap(file => {
    const name = relative(root, file), home = name.endsWith('dashboard/DashboardPanels.tsx');
    return paleLabels(readFileSync(file, 'utf8')).filter(text => !(home && PICTURES.includes(text))).map(text => `${name}: ${text.slice(0, 140)}`);
  });
  expect(found).toEqual([]);
});

it('finds such a label, and leaves a tint, dark words and the pointer state alone', () => {
  expect(paleLabels(`a = "bg-green-600 px-4 text-white"; b = 'text-white bg-amber-500/20'; c = "bg-indigo-600 text-white dark:bg-indigo-400 dark:text-gray-950"; d = "bg-amber-400 text-slate-950 hover:bg-amber-300"; e = 'bg-rose-500 hover:bg-rose-600'; f = 'h-2 bg-amber-500'`))
    .toEqual(['"bg-green-600 px-4 text-white"', "'bg-rose-500 hover:bg-rose-600'"]);
});

const light = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(part => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)
  .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
it.each(Object.entries(SERMON_SECTION_COLORS))('a button of the part «%s» can be read, also under the pointer', (_part, { action, actionHover }) => {
  for (const ground of [action, actionHover]) expect(1.05 / (light(ground) + 0.05)).toBeGreaterThanOrEqual(4.5);
});
