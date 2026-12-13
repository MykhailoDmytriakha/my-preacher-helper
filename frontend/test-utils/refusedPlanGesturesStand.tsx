import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';

import '@testing-library/jest-dom';

import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { settleEngine } from '@test-utils/documentEngineHarness';
import { holdPlanWrites } from '@test-utils/holdPlanWrites';
import { membershipEngineHarness } from '@test-utils/membershipEngineHarness';
import { TestProviders } from '@test-utils/test-providers';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * «Разложить мысли», a change of the plan the DEVICE refuses to store (IndexedDB: no room, a connection closed by the
 * browser). The person is told it was not saved, so it must not live anywhere: not on the board, and not in a later
 * save — the background retry, «Повторить», the person's next independent words. No network is NOT such a refusal.
 *
 * The real page, engine, checkpoints and commit queue; only the server, the transport and the disk are replaced.
 */
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'sermon' }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub() }));
jest.mock('@/hooks/useTextDictation', () => ({ useTextDictation: () => ({
  captureAcceptance: () => async () => undefined, accept: async () => undefined, discard: async () => undefined,
}) }));
jest.mock('@/services/sortAI.service');
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/sermons/sermon/structure',
}));
jest.mock('@/components/ExportButtons', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/FocusRecorderButton', () => {
  const React = require('react');
  return { FocusRecorderButton: ({ onRecordingStateChange }: { onRecordingStateChange?: (on: boolean) => void }) => {
    const [on, setOn] = React.useState(false);
    return React.createElement('button', { 'data-testid': 'recorder', 'data-active-recorder': on || undefined,
      onClick: () => { setOn(!on); onRecordingStateChange?.(!on); } });
  } };
});
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange }: { value: string; onChange: (next: string) => void }) =>
    <textarea value={value} onChange={event => onChange(event.target.value)} />,
}));

export const resource = { collection: 'sermons', id: 'sermon' };
export const DATE = '2026-12-07';
export const plan: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [
    { id: 'grace', text: 'Grace', subPoints: [{ id: 'gift', text: 'Gift', position: 1000 }, { id: 'free', text: 'Free', position: 2000 }] },
    { id: 'faith', text: 'Faith' },
    { id: 'works', text: 'Works' },
  ],
  conclusion: [],
};
export const thoughts = [{ id: 'first', text: 'Thought about grace', tags: [], date: DATE, outlinePointId: 'grace' }];
export const lists = { introduction: [], main: ['first'], conclusion: [], ambiguous: [] };
export const initial = (): ResourceSnapshot => ({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: JSON.parse(JSON.stringify({
  id: 'sermon', userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: DATE, thoughts, structure: lists, thoughtsBySection: lists, outline: plan,
})) as ResourceSnapshot['value'] });

type Nodes = { id: string; subPoints?: { id: string }[] }[];
export const shape = (points: Nodes) => points.map(point => point.subPoints?.length ? `${point.id}(${point.subPoints.map(sub => sub.id).join(',')})` : point.id);
export const planShape = (outline: SermonOutline) => [outline.introduction, outline.main, outline.conclusion].map(shape);
export const ORIGINAL = planShape(plan);

/** The plan as the person sees it: the nodes of each column in the order they stand on the page. */
export function shownShape() {
  const nodes = [...document.querySelectorAll<HTMLElement>('[data-mover-item]')].filter(node => ALL.includes(node.dataset.moverItem!));
  const inSection = (section: string) => nodes.filter(node => node.closest(`[data-mover-container="points/${section}"]`));
  const parentOf = (node: HTMLElement) => {
    const above = node.parentElement?.closest<HTMLElement>('[data-mover-item]');
    return above && ALL.includes(above.dataset.moverItem!) ? above : null;
  };
  return ['introduction', 'main', 'conclusion'].map(section => {
    const own = inSection(section);
    return own.filter(node => !parentOf(node)).map(node => {
      const children = own.filter(child => parentOf(child) === node).map(child => child.dataset.moverItem);
      return children.length ? `${node.dataset.moverItem}(${children.join(',')})` : node.dataset.moverItem!;
    });
  });
}
export const ALL = ['welcome', 'grace', 'gift', 'free', 'faith', 'works'];
export const row = (id: string) => {
  const found = document.querySelector<HTMLElement>(`[data-mover-item="${id}"]`);
  if (!found) throw new Error(`«${id}» is not on the board`);
  return found;
};

export const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
export const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }),
    { pointerId: 1, pointerType: 'mouse' });
export const place = (selector: string, box: DOMRect) => {
  const found = document.querySelector<HTMLElement>(selector);
  if (found) found.getBoundingClientRect = () => box;
};
/** jsdom has no layout: the main column gets the boxes a hand would meet. */
export function lay() {
  place('[data-mover-container="points/main"]', rect(0, 0, 300, 400));
  place('[data-mover-item="grace"]', rect(0, 0, 300, 160));
  place('[data-mover-container="main/grace"]', rect(0, 40, 300, 120));
  place('[data-mover-item="faith"]', rect(0, 170, 300, 60));
  place('[data-mover-item="works"]', rect(0, 240, 300, 60));
}
export async function carry(handle: HTMLElement, from: [number, number], to: [number, number]) {
  act(() => { handle.dispatchEvent(pointer('pointerdown', ...from)); });
  act(() => { window.dispatchEvent(pointer('pointermove', from[0] + 8, from[1] + 8)); });
  act(() => { window.dispatchEvent(pointer('pointermove', ...to)); });
  await act(async () => { window.dispatchEvent(pointer('pointerup', ...to)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

export const openMove = async (id: string) => {
  await act(async () => { fireEvent.click(within(row(id)).getAllByRole('button', { name: 'structure.movePoint' })[0]); });
  return within(await screen.findByRole('dialog'));
};
export const press = async (button: HTMLElement) => { await act(async () => { fireEvent.click(button); }); };

export const gestures: { name: string; make: () => Promise<void>; moved: string[][] }[] = [
  { name: 'a point carried by hand below its neighbours', moved: [['welcome'], ['faith', 'works', 'grace(gift,free)'], []],
    make: async () => { lay(); await carry(screen.getByTestId('point-grip-grace'), [10, 10], [10, 390]); } },
  { name: 'a point moved by «Переместить…»', moved: [['welcome'], ['grace(gift,free)', 'works', 'faith'], []],
    make: async () => {
      const dialog = await openMove('faith');
      const main = within(dialog.getByRole('region', { name: 'structure.mainPart' }));
      const places = main.getAllByRole('button', { name: /structure\.movePointAfter/ });
      await press(places.at(-1)!);
    } },
  { name: 'a sub-point moved under another point', moved: [['welcome'], ['grace(free)', 'faith(gift)', 'works'], []],
    make: async () => {
      const dialog = await openMove('gift');
      await press(within(dialog.getByRole('group', { name: 'Faith' })).getByRole('button', { name: 'structure.moveSubPointIntoPoint' }));
    } },
  { name: 'a point made a sub-point', moved: [['welcome'], ['grace(gift,free)', 'faith(works)'], []],
    make: async () => {
      const dialog = await openMove('works');
      const nests = dialog.getAllByRole('group', { name: /structure\.movePointNestUnder/ });
      await press(within(nests.at(-1)!).getByRole('button', { name: 'structure.moveSubPointIntoPoint' }));
    } },
  { name: 'a sub-point made a point', moved: [['welcome'], ['gift', 'grace(free)', 'faith', 'works'], []],
    make: async () => {
      const dialog = await openMove('gift');
      const main = within(dialog.getByRole('region', { name: 'structure.mainPart' }));
      await press(within(main.getByRole('group', { name: 'structure.moveSubPointPromote' })).getByRole('button', { name: 'structure.moveSubPointPromoteToStart' }));
    } },
];

export async function openBoard(snapshot = initial()) {
  const harness = membershipEngineHarness([snapshot]);
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser());
  const tree = (open: boolean) => <TestProviders><DataEngineProvider>{open ? <StructurePage /> : <p>List of sermons</p>}</DataEngineProvider></TestProviders>;
  const view = render(tree(true));
  await waitFor(() => expect(shownShape()).toEqual(ORIGINAL));
  await act(async () => { await settleEngine(); });
  const commands = () => jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>);
  const saved = () => harness.read(resource).value as unknown as Sermon;
  const settle = () => act(async () => { await harness.engine.retry(); await settleEngine(); });
  return { harness, view, commands, saved, settle,
    leaveAtWrite: () => flushSync(() => view.rerender(tree(false))),
    leave: async () => { await act(async () => { view.rerender(tree(false)); await settleEngine(); }); },
    comeBack: async () => {
      view.rerender(tree(true));
      await waitFor(() => expect(row('works')).toBeInTheDocument());
      await act(async () => { await settleEngine(); });
    },
    /** The disk refuses everything while the gesture is stored, then works again. */
    refuse: async (gesture: () => Promise<void>) => {
      let refused = 0;
      harness.disk.writeFailureFor = () => { refused += 1; return true; };
      await gesture();
      await act(async () => { await settleEngine(); });
      harness.disk.writeFailureFor = undefined;
      expect(refused).toBeGreaterThan(0);
    } };
}

export const pause = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
  jest.spyOn(toast, 'error').mockReturnValue('toast');
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; jest.restoreAllMocks(); });

/** Unrelated words of the person: a sketch under «Welcome», which none of the gestures touches. */
export const SKETCH = 'A question to ask the listeners';
export async function addSketch() {
  const heading = screen.getAllByRole('heading', { name: 'Welcome' })[0].closest<HTMLElement>('[data-mover-item]')!;
  fireEvent.click(within(heading).getAllByRole('button', { name: 'scratch.node.label' })[0]);
  const field = within(heading).getByPlaceholderText('planEditor.note.placeholder');
  fireEvent.change(field, { target: { value: SKETCH } });
  await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
}
export const sketches = (sermon: Sermon) => (sermon.scratch ?? []).map(note => note.text);


export { act, fireEvent, screen, waitFor, within, toast, holdPlanWrites, membershipEngineHarness, createBrowserDataEngine, flushSync, render, DataEngineProvider, TestProviders, StructurePage, settleEngine };
