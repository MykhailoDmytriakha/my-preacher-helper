import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';

import '@testing-library/jest-dom';

import { EngineStructureWriterProvider } from '@/(pages)/(private)/sermons/[id]/components/EngineStructureWriterProvider';
import SermonOutline from '@/components/sermon/SermonOutline';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataDocumentProvider, DataEngineProvider, useDataDocument } from '@/data-engine/react.client';
import { settleEngine } from '@test-utils/documentEngineHarness';
import { holdPlanWrites } from '@test-utils/holdPlanWrites';
import { membershipEngineHarness } from '@test-utils/membershipEngineHarness';
import { TestProviders } from '@test-utils/test-providers';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline as Plan } from '@/models/models';

/**
 * The plan beside the sermon, a move the DEVICE refuses to store. The list says it was not saved, so the move must not
 * reach the document by any later way: the background retry, or the next edit this panel makes on its own queue.
 *
 * The real engine, checkpoints and commit queue: `SermonOutline.mover.engine.test.tsx` refuses a write before the draft
 * is changed, which is how a place that is gone refuses, not how a disk does.
 */
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'sermon' };
const plan: Plan = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [
    { id: 'grace', text: 'Grace', subPoints: [{ id: 'gift', text: 'Gift', position: 1000 }, { id: 'free', text: 'Free', position: 2000 }] },
    { id: 'faith', text: 'Faith' },
    { id: 'works', text: 'Works' },
  ],
  conclusion: [],
};
const empty = { introduction: [], main: [], conclusion: [], ambiguous: [] };
const initial = (): ResourceSnapshot => ({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: JSON.parse(JSON.stringify({
  id: 'sermon', userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07', thoughts: [], structure: empty, thoughtsBySection: empty, outline: plan,
})) as ResourceSnapshot['value'] });

type Nodes = { id: string; subPoints?: { id: string }[] }[];
const shape = (points: Nodes) => points.map(point => point.subPoints?.length ? `${point.id}(${point.subPoints.map(sub => sub.id).join(',')})` : point.id);
const planShape = (outline: Plan) => [outline.introduction, outline.main, outline.conclusion].map(shape);
const ORIGINAL = planShape(plan);

const row = (id: string) => document.querySelector<HTMLElement>(`[data-mover-item="${id}"]`)!;
/** The plan as the list draws it. */
const shownShape = () => ['introduction', 'main', 'conclusion'].map(section => {
  const list = document.querySelector(`[data-mover-container="points/${section}"]`);
  const nodes = [...(list?.querySelectorAll<HTMLElement>('[data-mover-item]') ?? [])];
  const parentOf = (node: HTMLElement) => node.parentElement?.closest<HTMLElement>('[data-mover-item]') ?? null;
  return nodes.filter(node => !parentOf(node)).map(node => {
    const children = nodes.filter(child => parentOf(child) === node).map(child => child.dataset.moverItem);
    return children.length ? `${node.dataset.moverItem}(${children.join(',')})` : node.dataset.moverItem!;
  });
});

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }),
    { pointerId: 1, pointerType: 'mouse' });
const box = (element: HTMLElement | null, place: DOMRect) => { if (element) element.getBoundingClientRect = () => place; };
/** jsdom has no layout. Every carry starts from the plan as it stood at first, so one set of boxes serves them all. */
function lay() {
  const list = (id: string) => document.querySelector<HTMLElement>(`[data-mover-container="${id}"]`);
  box(list('points/main'), rect(0, 0, 300, 180));
  box(row('grace'), rect(0, 0, 300, 100));
  box(row('gift'), rect(41, 40, 259, 18));
  box(row('free'), rect(41, 60, 259, 18));
  box(row('faith'), rect(0, 100, 300, 40));
  box(row('works'), rect(0, 140, 300, 40));
  if (row('faith')?.contains(row('gift'))) {
    box(row('faith'), rect(0, 100, 300, 50));
    box(row('gift'), rect(41, 120, 259, 18));
    box(row('works'), rect(0, 150, 300, 40));
  }
  if (row('faith')?.contains(row('works'))) {
    box(row('faith'), rect(0, 100, 300, 80));
    box(row('works'), rect(41, 130, 259, 18));
  }
  box(list('points/introduction'), rect(0, 300, 300, 40));
  box(row('welcome'), rect(0, 300, 300, 40));
}
/** From the press to the release; the write it makes is not waited for. */
async function carry(id: string, from: [number, number], to: [number, number]) {
  lay();
  const grip = screen.queryByTestId(`point-grip-${id}`) ?? row(id).querySelector<HTMLElement>('[data-gesture-ignore]')!;
  act(() => { grip.dispatchEvent(pointer('pointerdown', ...from)); });
  act(() => { window.dispatchEvent(pointer('pointermove', from[0] + 8, from[1] + 8)); });
  act(() => { window.dispatchEvent(pointer('pointermove', ...to)); });
  await act(async () => { window.dispatchEvent(pointer('pointerup', ...to)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
const press = async (button: HTMLElement) => { await act(async () => { fireEvent.click(button); }); };
const moveWindow = async (id: string) => {
  await press(within(row(id)).getAllByRole('button', { name: 'structure.movePoint' })[0]);
  return within(await screen.findByRole('dialog'));
};

interface Gesture { name: string; make: () => Promise<void>; moved: string[][] }
const gestures: Gesture[] = [
  { name: 'a point carried above its neighbour', moved: [['welcome'], ['grace(gift,free)', 'works', 'faith'], []],
    make: () => carry('works', [10, 160], [20, 110]) },
  { name: 'a point carried into another point', moved: [['welcome'], ['grace(gift,free)', 'faith(works)'], []],
    make: () => carry('works', [10, 160], [100, 120]) },
  { name: 'a sub-point moved under another point', moved: [['welcome'], ['grace(free)', 'faith(gift)', 'works'], []],
    make: async () => {
      const dialog = await moveWindow('gift');
      await press(within(dialog.getByRole('group', { name: 'Faith' })).getAllByRole('button')[0]);
    } },
  { name: 'a sub-point made a point', moved: [['welcome'], ['gift', 'grace(free)', 'faith', 'works'], []],
    make: async () => {
      const dialog = await moveWindow('gift');
      const main = within(dialog.getAllByRole('group', { name: 'structure.moveSubPointPromote' })[1]);
      await press(main.getAllByRole('button')[0]);
    } },
];

/** The sermon page's own arrangement: the list draws the document the engine holds. */
function Panel() {
  const { data } = useDataDocument({ collection: 'sermons', id: 'sermon' });
  return data ? <SermonOutline sermon={data as unknown as Sermon} /> : null;
}
async function openPanel() {
  const harness = membershipEngineHarness([initial()]);
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser());
  const tree = (open: boolean) => <TestProviders><DataEngineProvider>{open ?
    <DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
      <EngineStructureWriterProvider sermonId="sermon"><Panel /></EngineStructureWriterProvider>
    </DataDocumentProvider> : <p>List of sermons</p>}
  </DataEngineProvider></TestProviders>;
  const view = render(tree(true));
  await waitFor(() => expect(shownShape()).toEqual(ORIGINAL));
  await act(async () => { await settleEngine(); });
  await waitFor(() => expect(screen.getByTestId('point-grip-works')).toBeInTheDocument());
  const settle = () => act(async () => { await harness.engine.retry(); await settleEngine(); });
  return { harness, settle,
    leave: async () => { await act(async () => { view.rerender(tree(false)); await settleEngine(); }); },
    comeBack: async () => {
      view.rerender(tree(true));
      await waitFor(() => expect(row('works')).toBeInTheDocument());
      await act(async () => { await settleEngine(); });
    },
    saved: () => harness.read(resource).value as unknown as Sermon,
    commands: () => jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>),
    /** Everything the person does is delivered: the retry, the pause of the autosave, the retry again. */
    finish: async () => {
      await settle();
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 900)); });
      await settle();
    },
    refuse: async (gesture: () => Promise<void>) => {
      let refused = 0;
      harness.disk.writeFailureFor = () => { refused += 1; return true; };
      await gesture();
      await act(async () => { await settleEngine(); });
      harness.disk.writeFailureFor = undefined;
      expect(refused).toBeGreaterThan(0);
    },
    /** Only the first attempt to write fails. */
    refuseOnce: () => {
      let refused = 0;
      harness.disk.writeFailureFor = () => { if (refused) return false; refused += 1; return true; };
      return () => refused;
    } };
}
async function addPoint(text: string) {
  fireEvent.click(within(screen.getByTestId('outline-section-introduction')).getByRole('button', { name: 'structure.addPointButton' }));
  const field = screen.getByPlaceholderText('structure.addPointPlaceholder');
  fireEvent.change(field, { target: { value: text } });
  await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
  await act(async () => { await settleEngine(); });
}
const introduction = (sermon: Sermon) => sermon.outline!.introduction.map(point => point.text);

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
  jest.spyOn(toast, 'error').mockReturnValue('toast');
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; jest.restoreAllMocks(); });

describe.each(gestures)('the plan beside the sermon: $name', ({ make, moved }) => {
  it('is stored when the device takes it', async () => {
    const { saved, finish } = await openPanel();
    await make();
    await finish();
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(shownShape()).toEqual(moved);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('leaves the list when the device refused it, and no later retry writes it', async () => {
    const { refuse, saved, commands, finish } = await openPanel();
    await refuse(make);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(shownShape()).toEqual(ORIGINAL);
    await finish();
    expect(commands().map(command => command.changes)).toEqual([]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    expect(shownShape()).toEqual(ORIGINAL);
  });

  it('is not brought along by the next edit of this panel', async () => {
    const { refuse, saved, finish } = await openPanel();
    await refuse(make);
    await addPoint('Hope');
    await finish();
    expect(introduction(saved())).toEqual(['Welcome', 'Hope']);
    expect(planShape(saved().outline!).slice(1)).toEqual(ORIGINAL.slice(1));
    expect(shownShape().slice(1)).toEqual(ORIGINAL.slice(1));
  });

  it('is stored once when the person makes it again', async () => {
    const { refuse, saved, commands, finish } = await openPanel();
    await refuse(make);
    await make();
    await finish();
    expect(commands()).toHaveLength(1);
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(shownShape()).toEqual(moved);
  });
});

describe('the plan beside the sermon: edits one right after another', () => {
  const [above, , underFaith, promoted] = gestures;

  it.each([
    { title: 'a refused sub-point, then an accepted point', first: underFaith, second: above, result: above.moved },
    { title: 'a refused promotion, then an accepted point', first: promoted, second: above, result: above.moved },
    { title: 'a refused point, then an accepted sub-point', first: above, second: underFaith, result: underFaith.moved },
  ])('$title: only the second is stored', async ({ first, second, result }) => {
    const { saved, finish, refuseOnce } = await openPanel();
    const refused = refuseOnce();
    await first.make();
    await second.make();
    await finish();
    expect(refused()).toBe(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(planShape(saved().outline!)).toEqual(result);
    expect(shownShape()).toEqual(result);
  });

  const moveGiftByHand = () => carry('gift', [52, 46], [100, 120]);
  it.each([
    { how: 'by hand', fail: true, move: moveGiftByHand },
    { how: 'by hand', fail: false, move: moveGiftByHand },
    { how: 'by menu', fail: true, move: underFaith.make },
  ])('removes a sub-point confirmed under its new parent (move $how, refused $fail)', async ({ move, fail }) => {
    const { harness, saved, finish, refuseOnce } = await openPanel();
    const refused = fail ? refuseOnce() : () => 0;
    harness.disk.holdCommit = true;
    try {
      await move();
      expect(shownShape()).toEqual(underFaith.moved);
      await press(within(row('gift')).getByRole('button', { name: 'common.delete' }));
      await press(within(row('faith')).getByText('common.delete', { selector: 'button' }));
      expect(row('gift')).toBeNull();
      expect(refused()).toBe(0);
    } finally {
      await act(async () => { harness.disk.holdCommit = false; harness.disk.finishCommit?.(); await settleEngine(); });
    }
    await finish();
    expect(refused()).toBe(fail ? 1 : 0);
    expect(toast.error).toHaveBeenCalledTimes(refused());
    const result = [['welcome'], ['grace(free)', 'faith', 'works'], []];
    expect(planShape(saved().outline!)).toEqual(result);
    expect(shownShape()).toEqual(result);
  });

  it.each([
    { refused: [], hand: true },
    { refused: ['faith'], hand: false },
    { refused: ['works'], hand: false },
    { refused: ['faith', 'works'], hand: true },
  ])('removes after two quick moves (refused $refused, by hand $hand)', async ({ refused, hand }) => {
    const { harness, saved, finish } = await openPanel();
    const failures: string[] = [];
    harness.disk.writeFailureFor = (key, value) => {
      if (!Array.isArray(key) || key[0] !== 'checkpoint') return false;
      const draft = (value as { checkpoint?: { draft?: Sermon } })?.checkpoint?.draft;
      const home = draft?.outline?.main.find(point => point.subPoints?.some(sub => sub.id === 'gift'))?.id;
      if (!home || !refused.some(id => id === home) || failures.includes(home)) return false;
      failures.push(home);
      return true;
    };
    harness.disk.holdCommit = true;
    try {
      if (hand) await moveGiftByHand();
      else await underFaith.make();
      expect(shownShape()).toEqual(underFaith.moved);
      if (hand) await carry('gift', [52, 127], [100, 165]);
      else {
        await moveWindow('gift');
        await press(within(screen.getByRole('group', { name: 'Works' })).getAllByRole('button')[0]);
      }
      expect(shownShape()[1]).toEqual(['grace(free)', 'faith', 'works(gift)']);
      await press(within(row('gift')).getByRole('button', { name: 'common.delete' }));
      await press(within(row('works')).getByText('common.delete', { selector: 'button' }));
      expect(row('gift')).toBeNull();
      expect(failures).toEqual([]);
    } finally {
      await act(async () => { harness.disk.holdCommit = false; harness.disk.finishCommit?.(); await settleEngine(); });
    }
    await finish();
    expect(failures).toEqual(refused);
    expect(toast.error).toHaveBeenCalledTimes(refused.length);
    const result = [['welcome'], ['grace(free)', 'faith', 'works'], []];
    expect(planShape(saved().outline!)).toEqual(result);
    expect(shownShape()).toEqual(result);
  });

  it('retains a pending nesting when the next move fails while the title is open', async () => {
    const { harness, saved, finish } = await openPanel();
    fireEvent.click(within(row('gift')).getAllByRole('button', { name: 'common.edit' })[0]);
    fireEvent.change(screen.getByDisplayValue('Gift'), { target: { value: 'Generous gift' } });
    // The first move is on disk. Hold just its completion, then refuse the checkpoint containing the second.
    let held = false, refused = 0;
    harness.disk.holdCompletionAfterCommit = (rows, mode) => {
      if (held || mode !== 'readwrite' || ![...rows.keys()].some(key => JSON.parse(key)[0] === 'request')) return false;
      held = true;
      return true;
    };
    try {
      await carry('works', [10, 160], [100, 120]);
      await waitFor(() => expect(held).toBe(true));
      expect(shownShape()[1]).toEqual(['grace(gift,free)', 'faith(works)']);
      harness.disk.writeFailureFor = (key, value) => {
        const draft = (value as { checkpoint?: { draft?: Sermon } })?.checkpoint?.draft;
        if (refused || !Array.isArray(key) || key[0] !== 'checkpoint' || !draft?.outline?.main.some(point => point.id === 'welcome')) return false;
        refused += 1;
        return true;
      };
      await carry('welcome', [10, 320], [20, 110]);
      expect(shownShape()[1]).toContain('welcome');
    } finally {
      harness.disk.holdCompletionAfterCommit = undefined;
      await act(async () => { harness.disk.finishCompletion(); await settleEngine(); });
    }
    await waitFor(() => expect(refused).toBe(1));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(screen.getByDisplayValue('Generous gift')).toBeInTheDocument();
    expect(shownShape()[1]).toEqual(['grace(gift,free)', 'faith(works)']);
    await addPoint('Hope');
    await finish();
    expect(screen.getByDisplayValue('Generous gift')).toBeInTheDocument();
    expect(introduction(saved())).toEqual(['Welcome', 'Hope']);
    expect(planShape(saved().outline!)[1]).toEqual(['grace(gift,free)', 'faith(works)']);
    expect(shownShape()).toEqual(planShape(saved().outline!));
  });

  it('keeps an accepted nesting when the next move is refused and a point is added at once', async () => {
    const { harness, saved, finish } = await openPanel();
    await carry('works', [10, 160], [100, 120]);
    await act(async () => { await settleEngine(); });
    let refused = 0;
    harness.disk.writeFailureFor = () => { refused += 1; return true; };
    const dialog = await moveWindow('gift');
    await press(within(dialog.getByRole('group', { name: 'Faith' })).getAllByRole('button')[0]);
    await act(async () => { await settleEngine(); });
    harness.disk.writeFailureFor = undefined;
    expect(refused).toBeGreaterThan(0);
    await addPoint('Hope');
    await finish();
    expect(introduction(saved())).toEqual(['Welcome', 'Hope']);
    expect(planShape(saved().outline!)[1]).toEqual(['grace(gift,free)', 'faith(works)']);
  });

  it('names a place that existed when the same point is moved again after a refusal', async () => {
    const { saved, commands, finish, refuseOnce } = await openPanel();
    const refused = refuseOnce();
    // «Works» above «Faith»: refused. At once, from there, to the introduction.
    await above.make();
    const dialog = await moveWindow('works');
    await press(within(dialog.getAllByRole('region')[0]).getAllByRole('button', { name: /^structure\.movePoint(After|ToStart|IntoSection)/ }).filter(button => !button.closest('[role="group"]')).at(-1)!);
    await finish();
    expect(refused()).toBe(1);
    expect(planShape(saved().outline!)).toEqual([['welcome', 'works'], ['grace(gift,free)', 'faith'], []]);
    const [command, ...rest] = commands();
    expect(rest).toEqual([]);
    // The opening the server hears is where the point stood in the document, not where the refused move had shown it.
    if (command.outlinePointPlacement) {
      expect(command.outlinePointPlacement.opening).toEqual({ section: 'main', previous: 'faith', next: null });
    }
  });

  it('asks nothing about the person\'s own two moves made while a slow device stores the first (a level, then a point)', async () => {
    const { harness, saved, finish } = await openPanel();
    const carryAtOnce = (id: string, from: [number, number], to: [number, number]) => {
      const grip = screen.getByTestId(`point-grip-${id}`);
      act(() => { grip.dispatchEvent(pointer('pointerdown', ...from)); });
      act(() => { window.dispatchEvent(pointer('pointermove', from[0] + 8, from[1] + 8)); });
      act(() => { window.dispatchEvent(pointer('pointermove', ...to)); });
      act(() => { window.dispatchEvent(pointer('pointerup', ...to)); });
    };
    harness.disk.holdCommit = true;
    lay();
    // «Works» into «Faith», and at once «Grace» below it, before the device has answered.
    carryAtOnce('works', [10, 160], [100, 120]);
    expect(shownShape()[1]).toEqual(['grace(gift,free)', 'faith(works)']);
    await act(async () => { await settleEngine(); });
    box(document.querySelector<HTMLElement>('[data-mover-container="points/main"]'), rect(0, 0, 300, 180));
    box(row('grace'), rect(0, 0, 300, 80)); box(row('faith'), rect(0, 90, 300, 80)); box(row('works'), rect(41, 130, 259, 18));
    carryAtOnce('grace', [10, 10], [10, 178]);
    expect(shownShape()[1]).toEqual(['faith(works)', 'grace(gift,free)']);
    await act(async () => { harness.disk.holdCommit = false; harness.disk.finishCommit?.(); await settleEngine(); });
    await finish();
    expect(toast.error).not.toHaveBeenCalled();
    expect(planShape(saved().outline!)).toEqual([['welcome'], ['faith(works)', 'grace(gift,free)'], []]);
    expect(shownShape()).toEqual([['welcome'], ['faith(works)', 'grace(gift,free)'], []]);
  });

  it('keeps the words of a title open while a move is refused', async () => {
    const { refuse, saved, finish } = await openPanel();
    fireEvent.click(within(row('welcome')).getAllByRole('button', { name: 'common.edit' })[0]);
    await refuse(above.make);
    const field = screen.getByDisplayValue('Welcome');
    fireEvent.change(field, { target: { value: 'Welcome all' } });
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    await finish();
    expect(introduction(saved())).toEqual(['Welcome all']);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it('offers a refused NEW POINT again: its words are not a gesture', async () => {
    const { refuse, saved, finish } = await openPanel();
    await refuse(() => addPoint('Hope'));
    const field = screen.getByDisplayValue('Hope');
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    await finish();
    expect(introduction(saved())).toEqual(['Welcome', 'Hope']);
  });
});

describe('two moves of a sub-point while storage waits', () => {
  it.each([
    { hand: true, refusals: 1 },
    { hand: false, refusals: 1 },
    { hand: true, refusals: 0 },
    { hand: true, refusals: 2 },
  ])('stores the latest available destination (by hand $hand, refusals $refusals)', async ({ hand, refusals }) => {
    const { harness, saved, finish, commands } = await openPanel();
    let refused = 0;
    harness.disk.holdCommit = true;
    harness.disk.writeFailureFor = () => {
      if (refused >= refusals) return false;
      refused += 1;
      return true;
    };
    const latest = ['grace(free)', 'faith', 'works(gift)'];
    let provisional: string[];
    try {
      if (hand) await carry('gift', [52, 46], [100, 120]);
      else await gestures[2].make();
      expect(shownShape()).toEqual(gestures[2].moved);
      if (hand) await carry('gift', [52, 127], [100, 165]);
      else {
        const dialog = await moveWindow('gift');
        await press(within(dialog.getByRole('group', { name: 'Works' })).getAllByRole('button')[0]);
      }
      provisional = shownShape()[1];
      expect(refused).toBe(0);
    } finally {
      await act(async () => { harness.disk.holdCommit = false; harness.disk.finishCommit?.(); await settleEngine(); });
    }
    harness.disk.writeFailureFor = undefined;
    await finish();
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
});

it.each(['neither', 'promotion', 'nesting'])('keeps a second change of level on leaving before the first answer (refused %s)', async refusal => {
  const nested = [['welcome'], ['grace(gift,free)', 'faith(works)'], []];
  const promoted = [['welcome', 'works'], ['grace(gift,free)', 'faith'], []];
  const { harness, saved, finish, settle, leave, comeBack } = await openPanel();
  const refused = await holdPlanWrites(harness.disk, async () => {
    await carry('works', [10, 160], [100, 120]);
    expect(shownShape()).toEqual(nested);
    await carry('works', [52, 138], [10, 335]);
    expect(shownShape()).toEqual(promoted);
    await leave();
    expect(screen.getByText('List of sermons')).toBeInTheDocument();
  }, outline => refusal === 'promotion' ? outline.introduction.some(point => point.id === 'works')
    : refusal === 'nesting' && outline.main.some(point => point.id === 'faith' && point.subPoints?.some(sub => sub.id === 'works')));
  await settle();
  await comeBack();
  await finish();
  const expected = refusal === 'promotion' ? nested : refusal === 'nesting' ? ORIGINAL : promoted;
  expect(planShape(saved().outline!)).toEqual(expected);
  expect(shownShape()).toEqual(expected);
  if (refusal === 'neither') expect(toast.error).not.toHaveBeenCalled();
  else {
    expect(refused()).toBe(true);
    expect(toast.error).toHaveBeenCalledWith('structure.moveNotSavedAfterLeaving');
  }
});
