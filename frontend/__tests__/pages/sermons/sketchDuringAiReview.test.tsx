import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { sortItemsWithAI } from '@/services/sortAI.service';
import { documentEngineHarness } from '@test-utils/documentEngineHarness';
import { TestProviders } from '@test-utils/test-providers';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'sermon' }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub() }));
jest.mock('@/hooks/useTextDictation', () => ({ useTextDictation: () => ({
  captureAcceptance: () => async () => undefined, accept: async () => undefined, discard: async () => undefined,
}) }));
jest.mock('@/components/thought/ThoughtTextHeader', () => ({ ThoughtTextHeader: () => null }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea aria-label="Thought text" value={value} onChange={event => onChange(event.target.value)} />
  ),
}));
jest.mock('@/services/sortAI.service');
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => new URLSearchParams('mode=focus&section=main'),
  usePathname: () => '/sermons/sermon/structure',
}));
jest.mock('@/components/ExportButtons', () => ({ __esModule: true, default: () => null }));

const resource = { collection: 'sermons', id: 'sermon' };


const thoughts = ['a', 'b', 'c'].map(id => ({ id, text: `Thought ${id}`, tags: ['main'], date: '2026-11-07', outlinePointId: 'point' }));
const lists = { introduction: [], main: ['a', 'b', 'c'], conclusion: [], ambiguous: [] };
const sketch = (id: string, text: string) => ({ id, text, createdAt: `2026-12-01T00:00:0${id}.000Z`, section: 'main', outlinePointId: 'point' });

// BUG-20261226-sketch-edit-hidden-during-ai-review: the board waits for the review, the sketches on it do not.
it('shows a sketch edited, edited again and deleted while the AI proposals are open', async () => {
  const harness = documentEngineHarness({
    resource,
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Test sermon', verse: '', date: '2026-11-07', thoughts, structure: lists, thoughtsBySection: lists,
      scratch: [sketch('1', 'Old words'), sketch('2', 'Another sketch')],
      outline: { introduction: [], main: [{ id: 'point', text: 'Main point', note: 'A reminder' }], conclusion: [] } },
  });
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({ withCollections: true }));
  jest.mocked(sortItemsWithAI).mockImplementation(async (_column, items) => [...items].reverse());
  render(<TestProviders><DataEngineProvider><StructurePage /></DataEngineProvider></TestProviders>);
  await screen.findByText('Old words');
  fireEvent.click(screen.getByTestId('outline-point-ai-sort-point'));
  await screen.findByRole('button', { name: 'structure.acceptAllChanges' });

  const reword = async (shown: string, words: string) => {
    fireEvent.click(screen.getByText(shown));
    const field = await screen.findByDisplayValue(shown);
    fireEvent.change(field, { target: { value: words } });
    fireEvent.keyDown(field, { key: 'Enter' });
    // The closing editor holds the same words for a moment: wait for the row itself.
    await waitFor(() => expect(screen.getByText(words, { ignore: 'textarea' })).toBeInTheDocument());
    await act(async () => { await harness.engine.retry(); });
  };
  const stored = () => (harness.server.value as unknown as { scratch: { text: string }[] }).scratch.map(note => note.text);

  await reword('Old words', 'New words');
  expect(screen.queryByText('Old words')).not.toBeInTheDocument();
  await reword('New words', 'Newer words');
  await waitFor(() => expect(stored()).toEqual(['Newer words', 'Another sketch']));

  fireEvent.click(within(screen.getByTestId('node-sketch-2')).getByRole('button', { name: 'scratch.node.delete' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'common.delete' }));
  await waitFor(() => expect(screen.queryByText('Another sketch')).not.toBeInTheDocument());
  // The review itself is still open, over the same proposals.
  expect(screen.getByRole('button', { name: 'structure.acceptAllChanges' })).toBeInTheDocument();
}, 60000);
