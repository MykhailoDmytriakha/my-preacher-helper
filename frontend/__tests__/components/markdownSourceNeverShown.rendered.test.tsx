// One rule on every screen: a text written in the rich editor is Markdown, so a screen shows it formatted
// or as plain words, never its `**`, `###` and `>`. Runs against the REAL react-markdown.
jest.unmock('react-markdown');
jest.unmock('remark-gfm');
jest.unmock('rehype-raw');
jest.unmock('rehype-sanitize');

import { fireEvent, render, screen } from '@testing-library/react';

import { OrphanedPlanText } from '@/(pages)/(private)/sermons/[id]/plan/OrphanedPlanText';
import KeyFragmentsModal from '@/components/plan/KeyFragmentsModal';
import ThoughtCard from '@/components/ThoughtCard';

import type { SermonPoint, Thought } from '@/models/models';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { text?: string }) => options?.text ? `${key} ${options.text}` : key, i18n: { language: 'en' } }),
}));
const mockCopy = jest.fn();
jest.mock('@/hooks/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: mockCopy, isCopied: false, reset: jest.fn() }) }));

const SOURCE = '### Questions\n\n**2 Kings 4:1-7.** A debt was left.\n\n> What is in the house?\n\n- Whose debt was it?';
const MARKS = /\*\*|###|^> |^- /m;
const thought = { id: 't1', text: SOURCE, tags: ['main'], date: '2026-12-24', keyFragments: ['**A debt** was left'] } as Thought;

it('shows plan text whose card is gone formatted, and still copies its source', () => {
  const { container } = render(<OrphanedPlanText cells={[{ id: 'gone', text: SOURCE }]} onDiscard={jest.fn()} />);
  expect(screen.getByRole('heading', { name: 'Questions' })).toBeInTheDocument();
  expect(container.querySelector('blockquote')).toHaveTextContent('What is in the house?');
  expect(container.textContent).not.toMatch(MARKS);
  fireEvent.click(screen.getByText('plan.orphanedCopy'));
  expect(mockCopy).toHaveBeenCalledWith(SOURCE);
});

it('shows the thought and its kept fragments without marks where fragments are chosen', () => {
  render(<KeyFragmentsModal isOpen onClose={jest.fn()} outlinePoint={{ id: 'p1', text: 'Point' } as SermonPoint}
    thoughts={[thought]} onThoughtSave={jest.fn()} />);
  const text = screen.getByTestId('thought-text-t1');
  expect(text.querySelector('strong')).toHaveTextContent('2 Kings 4:1-7.');
  expect(text.textContent).not.toMatch(MARKS);
  expect(screen.getByText('A debt was left')).toBeInTheDocument();
});

it('names a thought by its words in the delete question', () => {
  render(<ThoughtCard thought={thought} index={0} allowedTags={[]} onDelete={jest.fn()} onEditStart={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /options|menu/i }));
  fireEvent.click(screen.getByText('common.delete'));
  const question = screen.getByText(/sermon\.deleteThoughtConfirm/);
  expect(question).toHaveTextContent('2 Kings 4:1-7. A debt was left.');
  expect(question.textContent).not.toMatch(MARKS);
});
