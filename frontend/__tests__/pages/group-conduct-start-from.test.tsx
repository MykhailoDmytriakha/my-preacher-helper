import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import ConductPage from '@/(pages)/(private)/groups/[id]/conduct/page';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { documentEngineHarness, settleEngine } from '../../test-utils/documentEngineHarness';

/** «Start from…» on the group page names a step in the address; this is the meeting screen that takes it. */
let mockRouteParams: { id?: string } = { id: 'group-1' };
let mockSearch = '';
jest.mock('next/navigation', () => ({
  useParams: () => mockRouteParams,
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(mockSearch),
  usePathname: () => '/groups/group-1/conduct',
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
// The order of the conflict rule has its own tests (`group-conduct-engine`); here only its answer matters.
let mockChoiceRequired = false;
jest.mock('@/hooks/useGroupConductForm', () => {
  const actual = jest.requireActual('@/hooks/useGroupConductForm');
  return { ...actual, useGroupConductForm: (...args: unknown[]) => {
    const result = actual.useGroupConductForm(...args);
    return mockChoiceRequired ? { ...result, form: { ...result.form, documentChoiceRequired: true } } : result;
  } };
});

const TITLES = ['Welcome', 'Statistics', 'Warm-up', 'Abraham and Lot', 'Prayer'];
const flow = TITLES.map((_, index) => ({ id: `step-${index + 1}`, templateId: `block-${index + 1}`, order: index + 1, durationMin: index === 3 ? 15 : null }));
const templates = TITLES.map((title, index) => ({ id: `block-${index + 1}`, type: 'topic', title, content: `Text of ${title}`, status: 'filled', createdAt: 'created', updatedAt: 'old' }));

beforeEach(() => { mockRouteParams = { id: 'group-1' }; mockSearch = ''; mockChoiceRequired = false; });

function open(search: string, value: Record<string, unknown> = {}) {
  mockSearch = search;
  const harness = documentEngineHarness({ resource: { collection: 'groups', id: 'group-1' },
    metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Family group', status: 'active', createdAt: 'created', updatedAt: 'old', flow, templates, ...value } as never });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const setupShown = jest.fn();
  const watch = new MutationObserver(() => { if (document.body.textContent?.includes('conduct.preflight.subtitle')) setupShown(); });
  watch.observe(document.body, { childList: true, subtree: true });
  const view = render(<DataEngineProvider><ConductPage /></DataEngineProvider>);
  return { harness, setupShown, unmount: () => { watch.disconnect(); view.unmount(); } };
}
const setupButton = () => screen.findByRole('button', { name: /conduct.preflight.startButton|Start Meeting/ });
/** The overview's blocks with a check. */
const checked = () => TITLES.filter((title) => screen.getByRole('button', { name: new RegExp(title) }).querySelector('svg'));
const heading = (title: string) => screen.findByRole('heading', { level: 1, name: title });

it('starts at the chosen block at once, without the setup and without writing to the group', async () => {
  const { harness, setupShown, unmount } = open('startFrom=step-4');
  expect(await heading('Abraham and Lot')).toBeVisible();
  expect(screen.getByText('4 / 5')).toBeVisible();
  expect(screen.getByText('15:00')).toBeVisible();
  // The meeting's time runs, with no planned length: the setup, where it is set, was passed by.
  expect(screen.getByTestId('meeting-clock')).toHaveTextContent('00:00');
  await act(async () => { await settleEngine(); });
  expect(setupShown).not.toHaveBeenCalled();
  expect(harness.transport.send).not.toHaveBeenCalled();
  unmount();
});

it('gives the blocks before the chosen one no check, and Back reaches them', async () => {
  const { unmount } = open('startFrom=step-4');
  await heading('Abraham and Lot');
  const peek = () => fireEvent.click(screen.getByRole('button', { name: /conduct.block.overview|Overview/ }));
  peek();
  expect(checked()).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: /Abraham and Lot/ }));
  fireEvent.click(screen.getByRole('button', { name: /conduct.block.prev|Back/ }));
  expect(await heading('Warm-up')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /conduct.block.next|Next/ }));
  await heading('Abraham and Lot');
  peek();
  // Been through now: a check, while the two before it still have none.
  expect(checked()).toEqual(['Warm-up']);
  unmount();
});

it('does not say that all blocks are completed when the first ones were skipped', async () => {
  const { unmount } = open('startFrom=step-5');
  await heading('Prayer');
  fireEvent.click(screen.getByRole('button', { name: /→$/ }));
  expect(await screen.findByRole('button', { name: /conduct.overview.end|End Meeting/ })).toBeVisible();
  expect(screen.queryByText(/conduct.overview.completed|All blocks completed/)).not.toBeInTheDocument();
  expect(checked()).toEqual(['Prayer']);
  unmount();
});

it('keeps the meeting where it is when the group changes under it', async () => {
  const { harness, unmount } = open('startFrom=step-4');
  await heading('Abraham and Lot');
  fireEvent.click(screen.getByRole('button', { name: /conduct.block.next|Next/ }));
  await heading('Prayer');
  await act(async () => { await harness.remote({ title: 'Family group, renamed', flow: [...flow].reverse().map((item, index) => ({ ...item, order: index + 1 })) } as never); });
  expect(screen.getByRole('heading', { level: 1, name: 'Prayer' })).toBeVisible();
  expect(screen.getByText('5 / 5')).toBeVisible();
  unmount();
});

it.each([
  ['a step that is gone', 'startFrom=removed-elsewhere', {}],
  ['a step whose block is gone', 'startFrom=step-4', { templates: templates.filter((block) => block.id !== 'block-4') }],
  ['no step', '', {}],
])('opens the ordinary setup for %s', async (_name, search, value) => {
  const { harness, unmount } = open(search, value);
  const start = await setupButton();
  await waitFor(() => expect(start).toBeEnabled());
  expect(within(screen.getByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.click(start);
  expect(await heading('Welcome')).toBeVisible();
  expect(harness.transport.send).not.toHaveBeenCalled();
  unmount();
});

// BUG-20261218-meeting-step-without-its-block-is-empty: the meeting came to such a step and showed nothing, not even a way on.
describe('a step whose block is gone', () => {
  const without = (...numbers: number[]) => ({ templates: templates.filter((_, index) => !numbers.includes(index + 1)) });
  const next = () => fireEvent.click(screen.getByRole('button', { name: /conduct.block.next|Next/ }));
  const start = async () => { const button = await setupButton(); await waitFor(() => expect(button).toBeEnabled()); fireEvent.click(button); };

  it('is passed by on the way on and on the way back', async () => {
    const { unmount } = open('', without(2, 3));
    await start();
    expect(await heading('Welcome')).toBeVisible();
    next();
    expect(await heading('Abraham and Lot')).toBeVisible();
    expect(screen.getByText('2 / 3')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /conduct.block.prev|Back/ }));
    expect(await heading('Welcome')).toBeVisible();
    unmount();
  });

  it('does not move the meeting that starts from a step after it', async () => {
    const { unmount } = open('startFrom=step-5', without(1, 3));
    expect(await heading('Prayer')).toBeVisible();
    expect(screen.getByText('3 / 3')).toBeVisible();
    unmount();
  });

  it('stays in the group when the meeting is started with a new duration', async () => {
    const { harness, unmount } = open('', without(2));
    const button = await setupButton();
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(screen.getAllByRole('spinbutton').at(-1)!, { target: { value: '25' } });
    fireEvent.click(button);
    expect(await heading('Welcome')).toBeVisible();
    await act(async () => { await settleEngine(); });
    const saved = harness.server.value!.flow as unknown as Array<{ id: string; durationMin: number | null }>;
    expect(saved.map(({ id, durationMin }) => [id, durationMin])).toEqual([['step-1', null], ['step-2', null], ['step-3', null], ['step-4', 15], ['step-5', 25]]);
    unmount();
  });

  it('leaves a way back to the group when no step has a block', async () => {
    const { unmount } = open('', without(1, 2, 3, 4, 5));
    await start();
    expect(await screen.findByText(/groupFlow.emptyState|No blocks yet/)).toBeVisible();
    expect(screen.getByRole('button', { name: /conduct.preflight.backToGroup|Back to group/ })).toBeVisible();
    unmount();
  });
});

it('opens the setup while the group waits for an answer about its version', async () => {
  mockChoiceRequired = true;
  const { unmount } = open('startFrom=step-4');
  expect(await setupButton()).toBeDisabled();
  await act(async () => { await settleEngine(); });
  expect(screen.queryByText('4 / 5')).not.toBeInTheDocument();
  unmount();
});

it('does not pull the person out of the setup when the missing block arrives later', async () => {
  const { harness, unmount } = open('startFrom=step-4', { templates: templates.filter((block) => block.id !== 'block-4') });
  await setupButton();
  await act(async () => { await harness.remote({ templates } as never); });
  expect(await screen.findByText('Abraham and Lot')).toBeVisible();
  expect(await setupButton()).toBeVisible();
  expect(screen.queryByText('4 / 5')).not.toBeInTheDocument();
  unmount();
});

it('starts at the chosen block from the offline address, where the router has no group id', async () => {
  mockRouteParams = {};
  window.history.replaceState(null, '', '/groups/group-1/conduct?startFrom=step-4');
  const { unmount } = open('startFrom=step-4');
  try { expect(await heading('Abraham and Lot')).toBeVisible(); } finally { unmount(); window.history.replaceState(null, '', '/'); }
});
