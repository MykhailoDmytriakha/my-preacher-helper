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

const resource = { collection: 'sermons', id: 'sermon' };
const DATE = '2026-12-07';
const plan: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [
    { id: 'grace', text: 'Grace', subPoints: [{ id: 'gift', text: 'Gift', position: 1000 }, { id: 'free', text: 'Free', position: 2000 }] },
    { id: 'faith', text: 'Faith' },
    { id: 'works', text: 'Works' },
  ],
  conclusion: [],
};
const thoughts = [{ id: 'first', text: 'Thought about grace', tags: [], date: DATE, outlinePointId: 'grace' }];
const lists = { introduction: [], main: ['first'], conclusion: [], ambiguous: [] };
const initial = (): ResourceSnapshot => ({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: JSON.parse(JSON.stringify({
  id: 'sermon', userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: DATE, thoughts, structure: lists, thoughtsBySection: lists, outline: plan,
})) as ResourceSnapshot['value'] });

type Nodes = { id: string; subPoints?: { id: string }[] }[];
const shape = (points: Nodes) => points.map(point => point.subPoints?.length ? `${point.id}(${point.subPoints.map(sub => sub.id).join(',')})` : point.id);
const planShape = (outline: SermonOutline) => [outline.introduction, outline.main, outline.conclusion].map(shape);
const ORIGINAL = planShape(plan);

/** The plan as the person sees it: the nodes of each column in the order they stand on the page. */
function shownShape() {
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
const ALL = ['welcome', 'grace', 'gift', 'free', 'faith', 'works'];
const row = (id: string) => {
  const found = document.querySelector<HTMLElement>(`[data-mover-item="${id}"]`);
  if (!found) throw new Error(`«${id}» is not on the board`);
  return found;
};

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }),
    { pointerId: 1, pointerType: 'mouse' });
const place = (selector: string, box: DOMRect) => {
  const found = document.querySelector<HTMLElement>(selector);
  if (found) found.getBoundingClientRect = () => box;
};
/** jsdom has no layout: the main column gets the boxes a hand would meet. */
function lay() {
  place('[data-mover-container="points/main"]', rect(0, 0, 300, 400));
  place('[data-mover-item="grace"]', rect(0, 0, 300, 160));
  place('[data-mover-container="main/grace"]', rect(0, 40, 300, 120));
  place('[data-mover-item="faith"]', rect(0, 170, 300, 60));
  place('[data-mover-item="works"]', rect(0, 240, 300, 60));
}
async function carry(handle: HTMLElement, from: [number, number], to: [number, number]) {
  act(() => { handle.dispatchEvent(pointer('pointerdown', ...from)); });
  act(() => { window.dispatchEvent(pointer('pointermove', from[0] + 8, from[1] + 8)); });
  act(() => { window.dispatchEvent(pointer('pointermove', ...to)); });
  await act(async () => { window.dispatchEvent(pointer('pointerup', ...to)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

const openMove = async (id: string) => {
  await act(async () => { fireEvent.click(within(row(id)).getAllByRole('button', { name: 'structure.movePoint' })[0]); });
  return within(await screen.findByRole('dialog'));
};
const press = async (button: HTMLElement) => { await act(async () => { fireEvent.click(button); }); };

const gestures: { name: string; make: () => Promise<void>; moved: string[][] }[] = [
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

async function openBoard(snapshot = initial()) {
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

const pause = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
  jest.spyOn(toast, 'error').mockReturnValue('toast');
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; jest.restoreAllMocks(); });

/** Unrelated words of the person: a sketch under «Welcome», which none of the gestures touches. */
const SKETCH = 'A question to ask the listeners';
async function addSketch() {
  const heading = screen.getAllByRole('heading', { name: 'Welcome' })[0].closest<HTMLElement>('[data-mover-item]')!;
  fireEvent.click(within(heading).getAllByRole('button', { name: 'scratch.node.label' })[0]);
  const field = within(heading).getByPlaceholderText('planEditor.note.placeholder');
  fireEvent.change(field, { target: { value: SKETCH } });
  await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
}
const sketches = (sermon: Sermon) => (sermon.scratch ?? []).map(note => note.text);

describe.each(gestures)('$name', ({ make, moved, name }) => {
  it('is stored when the device takes it', async () => {
    const { saved, settle } = await openBoard();
    await make();
    await settle();
    await pause(900);
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(shownShape()).toEqual(moved);
  });

  it('leaves the board when the device refused it, and is said once', async () => {
    const { refuse } = await openBoard();
    await refuse(make);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(shownShape()).toEqual(ORIGINAL);
  });

  it('is not stored by the background retry after the device refused it', async () => {
    const { refuse, saved, commands, settle } = await openBoard();
    await refuse(make);
    await settle();
    await pause(900);
    await settle();
    expect(commands().map(command => command.changes)).toEqual([]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it('is not carried by the next independent words', async () => {
    const { refuse, saved, settle } = await openBoard();
    await refuse(make);
    if (name.includes('carried')) lay();
    await addSketch();
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it('does not take along the words written just before it', async () => {
    const { refuse, saved, settle } = await openBoard();
    await addSketch();
    if (name.includes('carried')) lay();
    await refuse(make);
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    expect(shownShape()).toEqual(ORIGINAL);
  });

  it('does not come back after the page is left and opened again', async () => {
    const { refuse, saved, settle, leave, comeBack } = await openBoard();
    await refuse(make);
    await leave();
    await settle();
    await comeBack();
    await settle();
    await pause(900);
    expect(shownShape()).toEqual(ORIGINAL);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it('is stored once when the person makes it again', async () => {
    const { refuse, saved, commands, settle } = await openBoard();
    await refuse(make);
    expect(shownShape()).toEqual(ORIGINAL);
    await make();
    await settle();
    await pause(900);
    await settle();
    expect(commands()).toHaveLength(1);
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(shownShape()).toEqual(moved);
  });
});

describe('what the refusal of a gesture must not change', () => {
  it('takes the move immediately after the device recovers from a refused sketch save', async () => {
    const { harness, saved, commands, settle } = await openBoard();
    let refused = 0;
    harness.disk.writeFailureFor = (key, value) => {
      if (refused || !Array.isArray(key) || key[0] !== 'request' || !JSON.stringify(value)?.includes(SKETCH)) return false;
      refused += 1;
      return true;
    };
    await addSketch();
    await pause(900);
    expect(refused).toBe(1);
    harness.disk.writeFailureFor = undefined;
    jest.mocked(toast.error).mockClear();
    await gestures[0].make();
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(gestures[0].moved);
    expect(commands().map(command => command.outlinePointPlacement?.pointId)).toEqual([undefined, 'grace']);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('delivers the preceding sketch without a manual retry if only the point request was refused', async () => {
    const { harness, saved, commands } = await openBoard();
    await addSketch();
    let refused = 0;
    harness.disk.writeFailureFor = (key, value) => {
      if (refused || !Array.isArray(key) || key[0] !== 'request' || !JSON.stringify(value)?.includes('outlinePointPlacement')) return false;
      refused += 1;
      return true;
    };
    await gestures[0].make();
    await act(async () => { await settleEngine(); });
    expect(refused).toBe(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    await pause(900);
    await act(async () => { await settleEngine(); });
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    expect(commands()).toHaveLength(1);
    expect(commands()[0].outlinePointPlacement).toBeUndefined();
  });

  it('stores independent words', async () => {
    const { saved, settle } = await openBoard();
    await addSketch();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
  });

  it('keeps refused WORDS and stores them once the device takes them', async () => {
    const { refuse, saved, settle } = await openBoard();
    await refuse(addSketch);
    expect(screen.getByText(SKETCH)).toBeInTheDocument();
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it.each(gestures)('$name: keeps it without the network and delivers it later', async ({ make, moved }) => {
    const { harness, saved, settle } = await openBoard();
    act(() => { harness.engine.setOnline(false); });
    await make();
    await settle();
    expect(shownShape()).toEqual(moved);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    await act(async () => { harness.engine.setOnline(true); await settleEngine(); });
    await settle();
    await pause(900);
    await settle();
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('gestures one right after another', () => {
  const [, pointMove, subPointMove, nesting, promotion] = gestures;
  /** The first write attempt fails, everything after it is taken. */
  const refuseFirstWrite = (harness: ReturnType<typeof membershipEngineHarness>) => {
    let refused = 0;
    harness.disk.writeFailureFor = () => { if (refused) return false; refused += 1; return true; };
    return () => refused;
  };
  it.each([
    { title: 'a refused point, then an accepted sub-point', first: pointMove, second: subPointMove, result: [['welcome'], ['grace(free)', 'faith(gift)', 'works'], []] },
    { title: 'a refused sub-point, then an accepted point', first: subPointMove, second: pointMove, result: [['welcome'], ['grace(gift,free)', 'works', 'faith'], []] },
    { title: 'a refused nesting, then an accepted sub-point', first: nesting, second: subPointMove, result: [['welcome'], ['grace(free)', 'faith(gift)', 'works'], []] },
    { title: 'a refused promotion, then an accepted point', first: promotion, second: pointMove, result: [['welcome'], ['grace(gift,free)', 'works', 'faith'], []] },
  ])('$title: only the second is stored', async ({ first, second, result }) => {
    const { harness, saved, settle } = await openBoard();
    const refused = refuseFirstWrite(harness);
    await first.make();
    await second.make();
    await settle();
    await pause(900);
    await settle();
    expect(refused()).toBe(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(planShape(saved().outline!)).toEqual(result);
    expect(shownShape()).toEqual(result);
  });
});

// Both carries taken: `app/data-engine/__tests__/scenarios/ownPointMoveTwice.test.ts`, on the real command server.
describe('the same point carried twice, the second time before the device answered the first', () => {
  /** A carry with nothing awaited: the second one starts while the first write is still on its way. */
  function carryAtOnce(id: string, order: string[], to: number) {
    place('[data-mover-container="points/main"]', rect(0, 0, 300, 300));
    order.forEach((node, index) => place(`[data-mover-item="${node}"]`, rect(0, index * 100, 300, 90)));
    const y = order.indexOf(id) * 100 + 10;
    act(() => { screen.getByTestId(`point-grip-${id}`).dispatchEvent(pointer('pointerdown', 10, y)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 18, y + 8)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 10, to)); });
    act(() => { window.dispatchEvent(pointer('pointerup', 10, to)); });
  }
  it.each([
    { refusals: 1, main: ['faith', 'grace(gift,free)', 'works'] },
    { refusals: 2, main: ['grace(gift,free)', 'faith', 'works'] },
  ])('stores where the hand left it last, and names no place that was never stored (refused: $refusals)', async ({ refusals, main }) => {
    const { harness, saved, commands, settle } = await openBoard();
    let refused = 0;
    harness.disk.writeFailureFor = () => { if (refused >= refusals) return false; refused += 1; return true; };
    // «Grace» to the end, and at once from there between «Faith» and «Works».
    carryAtOnce('grace', ['grace', 'faith', 'works'], 295);
    expect(shownShape()[1]).toEqual(['faith', 'works', 'grace(gift,free)']);
    carryAtOnce('grace', ['faith', 'works', 'grace'], 120);
    expect(shownShape()[1]).toEqual(['faith', 'grace(gift,free)', 'works']);
    await act(async () => { await settleEngine(); await new Promise(resolve => setTimeout(resolve, 0)); });
    harness.disk.writeFailureFor = undefined;
    await settle();
    await pause(900);
    await settle();
    expect(refused).toBe(refusals);
    expect(toast.error).toHaveBeenCalledTimes(refusals);
    expect(planShape(saved().outline!)).toEqual([['welcome'], main, []]);
    expect(shownShape()).toEqual([['welcome'], main, []]);
    // Every opening the server heard is a place the point had in the document before that command.
    expect(commands().map(command => command.outlinePointPlacement?.opening)).toEqual(
      refusals === 1 ? [{ section: 'main', previous: null, next: 'faith' }] : []);
  });
});

describe('«Отменить» the device refused', () => {
  it.each(gestures.filter(gesture => !gesture.name.includes('carried')))('$name: the accepted gesture stays, its way back is not stored', async ({ make, moved }) => {
    const success = jest.spyOn(toast, 'success').mockReturnValue('offer');
    const message = jest.spyOn(toast, 'message').mockReturnValue('offer');
    const { refuse, saved, settle } = await openBoard();
    await make();
    await settle();
    await pause(900);
    await settle();
    expect(planShape(saved().outline!)).toEqual(moved);
    const offer = [...success.mock.calls, ...message.mock.calls].map(([, options]) => options as { action?: { onClick: () => void } } | undefined)
      .findLast(options => options?.action)!;
    await refuse(async () => { await act(async () => { offer.action!.onClick(); }); });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(shownShape()).toEqual(moved);
    await settle();
    await pause(900);
    await settle();
    expect(planShape(saved().outline!)).toEqual(moved);
  });
});

describe('the page is left before the device answered', () => {
  it.each(gestures)('$name: reports a refused move even after navigating away, without replaying it', async ({ make, moved }) => {
    const { harness, saved, settle, leaveAtWrite, comeBack } = await openBoard();
    let refused = 0;
    harness.disk.writeFailureFor = () => {
      if (refused) return false;
      refused += 1;
      leaveAtWrite();
      return true;
    };
    await make();
    expect(refused).toBe(1);
    expect(screen.getByText('List of sermons')).toBeInTheDocument();
    harness.disk.writeFailureFor = undefined;
    await settle();
    await pause(900);
    await settle();
    await comeBack();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('structure.moveNotSavedAfterLeaving');
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    expect(shownShape()).toEqual(ORIGINAL);
  });
});

describe('automatic save during a slow move', () => {
  it.each(gestures.slice(1, 3))('$name never reverses on the server when a sketch is corrected during the write', async ({ make, moved }) => {
    const note = { id: 'sketch', text: 'Old sketch', createdAt: '2026-12-07T00:00:00.000Z', outlinePointId: 'welcome' };
    const snapshot = initial();
    const { harness, saved, settle } = await openBoard({ ...snapshot, value: { ...snapshot.value, scratch: [note] } });
    const history: SermonOutline[] = [];
    const send = jest.mocked(harness.transport.send).getMockImplementation()!;
    jest.mocked(harness.transport.send).mockImplementation(async command => {
      const result = await send(command);
      if (result.kind === 'acknowledged') history.push(saved().outline!);
      return result;
    });
    // IndexedDB has committed the drop, but the document has not heard the result yet.
    let held = false;
    harness.disk.holdCompletionAfterCommit = (rows, mode) => {
      if (held || mode !== 'readwrite' || ![...rows.keys()].some(key => JSON.parse(key)[0] === 'request')) return false;
      held = true;
      return true;
    };
    try {
      await make();
      await waitFor(() => expect(held).toBe(true));
      const heading = within(row('welcome'));
      fireEvent.click(heading.getByText(note.text));
      const field = heading.getByDisplayValue(note.text);
      fireEvent.change(field, { target: { value: SKETCH } });
      await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    } finally {
      harness.disk.holdCompletionAfterCommit = undefined;
      await act(async () => { harness.disk.finishCompletion(); await settleEngine(); });
    }
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(history[0])).toEqual(moved);
    // Moving a sub-point also sets its height among the parent's thoughts.
    // Editing words must not renumber it or need another command to put it back.
    for (const received of history.slice(1)) expect(received).toEqual(history[0]);
    expect(history).toHaveLength(2);
    expect(shownShape()).toEqual(moved);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(gestures)('$name keeps the words and the gesture when the timer fires before storage answers', async ({ make, moved }) => {
    const { harness, saved, settle } = await openBoard();
    await addSketch();
    harness.disk.holdCommit = true;
    harness.disk.finishCommit = undefined;
    try {
      await make();
      await waitFor(() => expect(harness.disk.finishCommit).toEqual(expect.any(Function)));
      await pause(900);
    } finally {
      harness.disk.holdCommit = false;
      await act(async () => { harness.disk.finishCommit?.(); await settleEngine(); });
    }
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(shownShape()).toEqual(moved);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

/** The other device moved Works ahead of Grace while this copy still showed it last. */
it.each(['rest', 'sketch', 'new thought', 'dictation', 'new point'])('waits for the plan comparison and resumes after the choice (%s)', async activity => {
  const offered = jest.spyOn(toast, 'message').mockReturnValue('previous-move');
  const success = jest.spyOn(toast, 'success');
  const dismissed = jest.spyOn(toast, 'dismiss');
  const { harness, saved, settle } = await openBoard();
  const server = await harness.transport.send({
    kind: 'update', operationId: 'move-from-another-device', owner: 'owner', protocol: 1, resource,
    generation: 'g', dependsOn: [],
    outlinePointPlacement: { pointId: 'works', observedRevision: 1, time: null,
      opening: { section: 'main', previous: 'faith', next: null },
      destination: { section: 'main', previous: null, next: 'grace' } },
    changes: [{ path: ['outline'],
      before: { exists: true, value: { introduction: [{ id: 'welcome' }], main: [{ id: 'grace' }, { id: 'faith' }, { id: 'works' }], conclusion: [] } },
      after: { exists: true, value: { introduction: [{ id: 'welcome' }], main: [{ id: 'works' }, { id: 'grace' }, { id: 'faith' }], conclusion: [] } } }],
  });
  expect(server.kind).toBe('acknowledged');
  const send = jest.mocked(harness.transport.send).getMockImplementation()!;
  let deliver!: () => void;
  const signal = new Promise<void>(resolve => { deliver = resolve; });
  jest.mocked(harness.transport.send).mockImplementationOnce(async command => {
    await signal;
    return send(command);
  });
  await openMove('grace');
  const main = within(within(screen.getByRole('dialog')).getByRole('region', { name: 'structure.mainPart' }));
  await press(main.getAllByRole('button', { name: /structure\.movePointAfter/ })[0]);
  let recorder: HTMLElement | undefined;
  try {
    await waitFor(() => expect(offered).toHaveBeenCalledWith('structure.movePending', expect.objectContaining({
      action: expect.objectContaining({ label: 'structure.undo' }),
    })));
    expect(success).not.toHaveBeenCalled();
    if (activity === 'sketch') {
      const introduction = within(row('welcome'));
      await press(introduction.getAllByRole('button', { name: 'scratch.node.label' })[0]);
      fireEvent.change(introduction.getByPlaceholderText('planEditor.note.placeholder'), { target: { value: SKETCH } });
    } else if (activity === 'dictation') {
      recorder = within(row('welcome')).getAllByTestId('recorder')[0];
      await press(recorder);
    } else if (activity === 'new thought') {
      await press(screen.getAllByRole('button', { name: /structure\.addThoughtToPoint/ })[0]);
      const field = await within(screen.getByRole('dialog')).findByRole('textbox');
      await act(async () => { fireEvent.change(field, { target: { value: SKETCH } }); await settleEngine(); });
    } else if (activity === 'new point') {
      await press(screen.getAllByRole('button', { name: 'structure.addOutlinePoint' })[0]);
      fireEvent.change(screen.getByPlaceholderText('structure.newOutlinePointName'), { target: { value: SKETCH } });
    }
  } finally {
    deliver();
  }
  await settle();
  const answer = await screen.findByRole('button', { name: 'dataSync.useStoredVersion' });
  if (recorder) {
    expect(recorder).toBeVisible();
    expect(recorder.closest('[inert]')).toBeNull();
    expect(recorder).toHaveAttribute('data-active-recorder');
    await press(recorder);
  }
  expect(screen.queryAllByRole('button', { name: 'scratch.node.label' })).toHaveLength(0);
  expect(screen.queryAllByRole('button', { name: 'structure.movePoint' })).toHaveLength(0);
  expect(screen.getByText('structure.answerBeforeEditing')).toBeVisible();
  expect(screen.getAllByText('Thought about grace').find(text => !text.closest('[hidden]'))).toBeVisible();
  expect(dismissed).toHaveBeenCalledWith('previous-move');
  expect(success).not.toHaveBeenCalled();
  expect(sketches(saved())).toEqual([]);
  await press(answer);
  const confirm = await screen.findByRole('dialog');
  await press(within(confirm).getByRole('button', { name: /dataSync.confirmStoredField.confirm|dataSync.useStoredVersion/ }));
  await waitFor(() => expect(screen.queryByText('structure.answerBeforeEditing')).not.toBeInTheDocument());
  if (activity === 'new thought') {
    expect(await within(await screen.findByRole('dialog')).findByDisplayValue(SKETCH)).toBeVisible();
    return;
  }
  if (activity === 'new point') {
    expect(await screen.findByDisplayValue(SKETCH)).toBeVisible();
    return;
  }
  if (activity === 'sketch') {
    const resumed = within(row('welcome')).getByDisplayValue(SKETCH);
    await act(async () => { fireEvent.keyDown(resumed, { key: 'Enter' }); });
  } else {
    await addSketch();
  }
  await waitFor(() => expect(sketches(saved())).toEqual([SKETCH]), { timeout: 3500 });
  expect(saved().outline!.main.map(point => point.id)).toEqual(['works', 'grace', 'faith']);
});

it.each([1, 0, 2])('stores the latest available destination of a sub-point carried twice (refusals %s)', async refusals => {
  const { harness, saved, settle, commands } = await openBoard();
  let refused = 0;
  harness.disk.holdCommit = true;
  harness.disk.writeFailureFor = () => {
    if (refused >= refusals) return false;
    refused += 1;
    return true;
  };
  const placeParents = () => {
    lay();
    row('faith').querySelector<HTMLElement>('[data-mover-band-frame]')!.getBoundingClientRect = () => rect(0, 170, 300, 60);
    row('works').querySelector<HTMLElement>('[data-mover-band-frame]')!.getBoundingClientRect = () => rect(0, 240, 300, 60);
  };
  const latest = ['grace(free)', 'faith', 'works(gift)'];
  let provisional: string[];
  try {
    placeParents();
    place('[data-mover-item="gift"]', rect(41, 52, 259, 31));
    place('[data-mover-item="free"]', rect(41, 95, 259, 31));
    await carry(screen.getByTestId('subpoint-grip-gift'), [61, 62], [100, 193]);
    expect(shownShape()[1]).toEqual(['grace(free)', 'faith(gift)', 'works']);
    placeParents();
    place('[data-mover-item="gift"]', rect(41, 198, 259, 24));
    await carry(screen.getByTestId('subpoint-grip-gift'), [61, 212], [100, 264]);
    provisional = shownShape()[1];
    expect(refused).toBe(0);
  } finally {
    await act(async () => { harness.disk.holdCommit = false; harness.disk.finishCommit?.(); await settleEngine(); });
  }
  harness.disk.writeFailureFor = undefined;
  await settle();
  await pause(900);
  await settle();
  const result = refusals === 2 ? ORIGINAL[1] : latest;
  expect(provisional).toEqual(latest);
  expect(planShape(saved().outline!)[1]).toEqual(result);
  expect(shownShape()[1]).toEqual(result);
  expect(refused).toBe(refusals);
  expect(toast.error).toHaveBeenCalledTimes(refusals);
  if (refusals === 1) {
    expect(commands()).toHaveLength(1);
    expect(commands()[0].outlineSubpointMoves).toEqual([expect.objectContaining({
      subPointId: 'gift', observedRevision: 1,
      opening: { parentId: 'grace', previous: null, next: 'free' },
      destination: { parentId: 'works', previous: null, next: null },
    })]);
  }
});

async function nestThenPromoteWorks() {
  lay();
  row('faith').querySelector<HTMLElement>('[data-mover-band-frame]')!.getBoundingClientRect = () => rect(0, 170, 300, 60);
  await carry(screen.getByTestId('point-grip-works'), [10, 250], [100, 193]);
  expect(shownShape()[1]).toEqual(['grace(gift,free)', 'faith(works)']);
  lay();
  place('[data-mover-container="points/introduction"]', rect(0, 425, 300, 100));
  place('[data-mover-item="welcome"]', rect(0, 425, 300, 75));
  place('[data-mover-item="works"]', rect(41, 198, 259, 24));
  await carry(screen.getByTestId('subpoint-grip-works'), [61, 212], [10, 510]);
  expect(shownShape()).toEqual([['welcome', 'works'], ['grace(gift,free)', 'faith'], []]);
}

it.each(['neither', 'promotion', 'nesting'])('keeps a second change of level on leaving before the first answer (refused %s)', async refusal => {
  const nested = [['welcome'], ['grace(gift,free)', 'faith(works)'], []];
  const promoted = [['welcome', 'works'], ['grace(gift,free)', 'faith'], []];
  const { harness, saved, settle, leave, comeBack } = await openBoard();
  const refused = await holdPlanWrites(harness.disk, async () => {
    await nestThenPromoteWorks();
    await leave();
    expect(screen.getByText('List of sermons')).toBeInTheDocument();
  }, outline => refusal === 'promotion' ? outline.introduction.some(point => point.id === 'works')
    : refusal === 'nesting' && outline.main.some(point => point.id === 'faith' && point.subPoints?.some(sub => sub.id === 'works')));
  await settle();
  await comeBack();
  await pause(900);
  await settle();
  const expected = refusal === 'promotion' ? nested : refusal === 'nesting' ? ORIGINAL : promoted;
  expect(planShape(saved().outline!)).toEqual(expected);
  expect(shownShape()).toEqual(expected);
  if (refusal === 'neither') expect(toast.error).not.toHaveBeenCalled();
  else {
    expect(refused()).toBe(true);
    expect(toast.error).toHaveBeenCalledWith('structure.moveNotSavedAfterLeaving');
  }
});

it('names the refused move when a pending nesting succeeds and the next promotion fails', async () => {
  const { harness, saved, settle } = await openBoard();
  const refused = await holdPlanWrites(harness.disk, nestThenPromoteWorks,
    outline => outline.introduction.some(point => point.id === 'works'));
  await settle();
  await pause(900);
  await settle();
  expect(refused()).toBe(true);
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(toast.error).toHaveBeenCalledWith('structure.followUpMoveNotSaved');
  expect(planShape(saved().outline!)[1]).toEqual(['grace(gift,free)', 'faith(works)']);
  expect(shownShape()).toEqual(planShape(saved().outline!));
});
