/**
 * An indent made in the editor shows wherever the text is read (owner, 2026-12-25: «и в тексте абзаца отобразилось»).
 */
jest.unmock('react-markdown');
jest.unmock('remark-gfm');
jest.unmock('rehype-raw');
jest.unmock('rehype-sanitize');

import { render, screen } from '@testing-library/react';

import MarkdownDisplay from '@/components/MarkdownDisplay';
import PlanMarkdown from '@/components/plan/PlanMarkdown';

const STEP = '\u2003\u2003';

it.each([true, false])('shows a moved line moved, its wrapped rows under it (pencil: %s)', (pencil) => {
  render(<MarkdownDisplay pencil={pencil} content={`Peoples\n\n${STEP}From Esau\n\n${STEP}${STEP}**From Lot**`} />);
  expect(screen.getByText('Peoples')).not.toHaveAttribute('style');
  const esau = screen.getByText(/From Esau/);
  expect(esau.textContent).toBe(`${STEP}From Esau`);
  expect(esau.getAttribute('style')).toMatch(/padding-inline-start: 2em.*text-indent: -2em/);
  expect(screen.getByText('From Lot').closest('p')!.getAttribute('style')).toMatch(/padding-inline-start: 4em/);
});

it('shows one moved line among line breaks, the others where they stood, the search still lit', () => {
  const { container } = render(<MarkdownDisplay pencil searchQuery="Esau" content={`Peoples\\\n${STEP}From Esau\\\nFrom Lot`} />);
  const lines = [...container.querySelectorAll('p > span')];
  expect(lines.map((line) => line.textContent)).toEqual(['Peoples', `${STEP}From Esau`, 'From Lot']);
  expect(lines.map((line) => /padding-inline-start: 2em/.test(line.getAttribute('style')!))).toEqual([false, true, false]);
  expect(container.querySelector('mark')).toHaveTextContent('Esau');
});

it('leaves a paragraph with line breaks and no indent as it was', () => {
  const { container } = render(<MarkdownDisplay content={'One\\\nTwo'} />);
  expect(container.querySelectorAll('p > br')).toHaveLength(1);
  expect(container.querySelector('p > span')).toBeNull();
});

it('shows the first line moved in a plan too, and a dash after the indent as words', () => {
  const { container } = render(<PlanMarkdown markdown={`${STEP}- Foo\n\n${STEP}Bar`} />);
  expect(container.querySelector('li')).toBeNull();
  expect([...container.querySelectorAll('p')].map((line) => [line.textContent, /padding-inline-start: 2em/.test(line.getAttribute('style')!)]))
    .toEqual([[`${STEP}- Foo`, true], [`${STEP}Bar`, true]]);
});

/* Owner, 2026-12-27: any structure from two buttons — a list item goes with its mark, a quote with its rule. */
it('shows items, headings and quotes moved, the lines inside them where they stood', () => {
  const source = `- ${STEP}One\n  - Under\n- Two\n\n- ${STEP}Loose\n\n  Verse\n\n## ${STEP}Title\n\n> ${STEP}Quote\n>\n> ${STEP}${STEP}Deeper`;
  const { container } = render(<PlanMarkdown markdown={source} />);
  const styleOf = (words: string, tag: string) => {
    const found = [...container.querySelectorAll(tag)].find(node => node.textContent!.trim().startsWith(words));
    return found!.getAttribute('style') ?? '';
  };
  expect(styleOf('One', 'li')).toBe('margin-inline-start: 2em;');
  expect(styleOf('Loose', 'li')).toBe('margin-inline-start: 2em;');
  expect([styleOf('Under', 'li'), styleOf('Two', 'li'), styleOf('Verse', 'p'), styleOf('Quote', 'p')]).toEqual(['', '', '', '']);
  expect(styleOf('Title', 'h2')).toContain('padding-inline-start');
  expect(styleOf('Quote', 'blockquote')).toBe('margin-inline-start: 2em;');
  expect(styleOf('Deeper', 'p')).toMatch(/padding-inline-start: 2em/);
  // The spaces are drawn once, as the place, and not again in front of the words.
  expect(container.querySelector('li')!.textContent).not.toContain(STEP);
});
