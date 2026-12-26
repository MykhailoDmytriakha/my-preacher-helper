/** @jest-environment node */
import postcss from 'postcss';

import steps from '@/utils/pageWidthSteps.json';

import pageWidthPlugin from '../../scripts/postcss-page-width.cjs';

const written = async (css: string) => (await postcss([pageWidthPlugin()]).process(css, { from: undefined })).css;
const REACHES = ':where(:root:not([data-page-under~="1024px"]) *,[data-whole-window] *)';

describe('a width query in the style sheets', () => {
  it('also asks the page, on the element itself', async () => {
    const css = await written('@media (min-width: 1024px) { .dark .a:hover, .b\\:x::before { color: red } }');
    expect(css).toContain(`.dark .a:hover${REACHES}`);
    expect(css).toContain(`.b\\:x${REACHES}::before`);
  });

  it('hears an arbitrary variant too, written without a space', async () => {
    const css = await written('@media(min-width:1024px) and (pointer:fine) { .a { color: red } }');
    expect(css).toContain(`.a${REACHES}`);
    await expect(written('@media(min-width:777px) { .a { color: red } }')).rejects.toThrow(/pageWidthSteps/);
  });

  it('gives a `max-` rule to a narrow page in a wide window too', async () => {
    const css = await written('@media not all and (min-width: 768px) { .a { color: red } }');
    const root = postcss.parse(css);
    expect(root.nodes).toHaveLength(2);
    expect(root.nodes[0].toString()).toContain('.a {');
    expect(root.nodes[1].toString()).toContain('.a:where([data-page-under~="768px"] *):not(:where([data-whole-window] *))');
  });

  it('leaves everything else as it was', async () => {
    const css = '.a { color: red } @media print { .a { color: blue } }';
    expect(await written(css)).toBe(css);
    const preaching = '/* page-width: window — x */ @media (max-width: 640px) { .a { color: red } }';
    expect(await written(preaching)).toBe(preaching);
  });

  it('stops the build at a width the page would not know', async () => {
    await expect(written('@media (min-width: 777px) { .a { color: red } }')).rejects.toThrow(/pageWidthSteps/);
    await expect(written('@media (max-width: 640px) { .a { color: red } }')).rejects.toThrow(/min-width step/);
    expect(steps).toContain('1024px');
  });
});
