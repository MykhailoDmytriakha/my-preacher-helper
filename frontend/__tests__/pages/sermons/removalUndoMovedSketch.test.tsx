import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';

import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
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
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/sermons/sermon/structure',
}));
jest.mock('@/components/ExportButtons', () => ({ __esModule: true, default: () => null }));

const resource = { collection: 'sermons', id: 'sermon' };



const sketch = (id: string, text: string, at: object = {}) => ({ id, text, createdAt: `2026-12-01T00:00:0${id}.000Z`, section: 'main', ...at });

// BUG-20261226-point-removal-undo-takes-reordered-sketch, on the real page and engine.
it('brings a removed point back without the sketch the person has put elsewhere in the part since', async () => {
  const harness = documentEngineHarness({
    resource,
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Test sermon', verse: '', date: '2026-11-07', thoughts: [],
      scratch: [sketch('1', 'Loose sketch'), sketch('2', 'Moved sketch', { outlinePointId: 'point' }), sketch('3', 'Left sketch', { outlinePointId: 'point' })],
      outline: { introduction: [], main: [{ id: 'point', text: 'Main point' }], conclusion: [] } },
  });
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({ withCollections: true }));
  const offered = jest.spyOn(toast, 'message');
  render(<TestProviders><DataEngineProvider><StructurePage /></DataEngineProvider></TestProviders>);
  await screen.findByText('Moved sketch');
  const row = (id: string) => within(screen.getByTestId(`node-sketch-${id}`));

  fireEvent.click(screen.getByRole('button', { name: 'common.delete' }));
  const question = within(await screen.findByRole('dialog'));
  fireEvent.change(question.getByRole('textbox'), { target: { value: 'Main point' } });
  fireEvent.click(question.getByRole('button', { name: 'common.delete' }));
  await waitFor(() => expect(offered).toHaveBeenCalledWith('structure.pointDeleted', expect.anything()));
  const undoRemoval = (offered.mock.calls.find(([words]) => words === 'structure.pointDeleted')![1] as unknown as { action: { onClick: () => void } }).action.onClick;

  fireEvent.click(row('2').getByRole('button', { name: 'structure.movePoint' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'structure.movePointToStart' }));
  const stored = () => (harness.server.value as unknown as { scratch: { id: string; outlinePointId?: string }[] }).scratch.map(note => [note.id, note.outlinePointId ?? null]);
  await act(async () => { await harness.engine.retry(); });
  await waitFor(() => expect(stored()).toEqual([['2', null], ['1', null], ['3', null]]));

  await act(async () => { undoRemoval(); });
  await act(async () => { await harness.engine.retry(); });
  await waitFor(() => expect(stored()).toEqual([['2', null], ['1', null], ['3', 'point']]));
}, 60000);
