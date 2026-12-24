import { act, fireEvent, render, screen } from '@testing-library/react';

import ConductPage from '@/(pages)/(private)/groups/[id]/conduct/page';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { documentEngineHarness } from '../../test-utils/documentEngineHarness';

/** Two clocks of a running meeting: the block's and the whole meeting's (the owner, 2026-12-24). */
jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'group-1' }),
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/groups/group-1/conduct',
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const TITLES = ['Welcome', 'Warm-up', 'Prayer'];
const flow = TITLES.map((_, index) => ({ id: `step-${index + 1}`, templateId: `block-${index + 1}`, order: index + 1, durationMin: null }));
const templates = TITLES.map((title, index) => ({ id: `block-${index + 1}`, type: 'topic', title, content: '', status: 'filled', createdAt: 'created', updatedAt: 'old' }));

const pass = (seconds: number) => act(async () => { await jest.advanceTimersByTimeAsync(seconds * 1000); });
const press = async (name: RegExp) => { fireEvent.click(screen.getByRole('button', { name })); await act(async () => { await jest.advanceTimersByTimeAsync(0); }); };
const meeting = () => screen.getByTestId('meeting-clock').textContent;
const block = () => screen.getByTestId('block-clock').textContent;
const START = /conduct.preflight.startButton|Start Meeting/;
const NEXT = /conduct.block.next|Next/;
const PEEK = /^(conduct.block.overview|Overview)$/;
const FINISH = /^(conduct.block.overview|Overview) →$/;
const PAUSE = /conduct.block.pause|Pause/;
const RESUME = /conduct.block.resume|Resume/;

let unmount: () => void;
async function open() {
  const harness = documentEngineHarness({ resource: { collection: 'groups', id: 'group-1' },
    metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Family group', status: 'active', createdAt: 'created', updatedAt: 'old', flow, templates } as never });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  ({ unmount } = render(<DataEngineProvider><ConductPage /></DataEngineProvider>));
  await pass(1);
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => { unmount(); jest.useRealTimers(); });

it('counts the whole meeting across blocks, without a planned time', async () => {
  await open();
  await press(START);
  await pass(65);
  expect([block(), meeting()]).toEqual(['01:05', '01:05']);
  await press(NEXT);
  await pass(10);
  expect([block(), meeting()]).toEqual(['00:10', '01:15']);
});

it('counts from Start, not from opening the setup, and says the planned time', async () => {
  await open();
  await pass(120);
  fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '1' } });
  await press(START);
  await pass(5);
  expect(meeting()).toBe('00:05');
  expect(screen.getByTestId('meeting-clock')).not.toHaveClass('text-red-600');
  await pass(56);
  expect(meeting()).toBe('01:01');
  expect(screen.getByTestId('meeting-clock')).toHaveClass('text-red-600');
});

it('keeps true time when the device slept and no tick ran', async () => {
  await open();
  await press(START);
  await pass(10);
  jest.setSystemTime(Date.now() + 5 * 60_000);
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect([block(), meeting()]).toEqual(['05:10', '05:10']);
});

it('goes on while the overview is open, and shows both times there', async () => {
  await open();
  await press(START);
  await pass(10);
  await press(NEXT);
  await pass(5);
  await press(PEEK);
  await pass(20);
  expect(screen.getByRole('button', { name: /Warm-up/ })).toHaveTextContent('00:25');
  expect(meeting()).toBe('00:35');
  await press(/Warm-up/);
  expect([block(), meeting()]).toEqual(['00:25', '00:35']);
});

it('stops both on Pause, and stays paused through the overview until Resume', async () => {
  await open();
  await press(START);
  await pass(10);
  await press(PAUSE);
  await pass(60);
  await press(PEEK);
  await pass(60);
  await press(/Welcome/);
  await pass(60);
  expect([block(), meeting()]).toEqual(['00:10', '00:10']);
  await press(RESUME);
  await pass(5);
  expect([block(), meeting()]).toEqual(['00:15', '00:15']);
});

it('returns to a block with its own time and stops when the last block is done', async () => {
  await open();
  await press(START);
  await pass(10);
  await press(NEXT);
  await pass(10);
  await press(/conduct.block.prev|Back/);
  await pass(5);
  expect([block(), meeting()]).toEqual(['00:15', '00:25']);
  await press(NEXT);
  await press(NEXT);
  await pass(5);
  await press(FINISH);
  await pass(300);
  expect(meeting()).toBe('00:30');
  // Back into a block from the finished overview: the meeting goes on from the same time.
  await press(/Prayer/);
  await pass(5);
  expect([block(), meeting()]).toEqual(['00:10', '00:35']);
});
