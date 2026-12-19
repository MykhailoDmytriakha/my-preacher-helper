import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'sonner';

import { useOutlineConflict, type OutlineConflictPayload } from '@/components/plan-editor/useOutlineConflict';
import { outlineWords } from '@/components/plan-editor/OutlineEditReview';
import { OutlineConflictQuestion, wholeOutlineChoice } from '@/components/sermon/OutlineConflictQuestion';
import { OutlineWriteRecovery } from '@/components/sermon/OutlineWriteRecovery';
import { OutlineCollisionError } from '@/services/sermons.client';
import { draftKey, findDraftCopies, saveDraft } from '@/utils/durableDraft';

import type { PersistedConflict } from '@/hooks/usePersistedConflict';
import type { SermonOutline } from '@/models/models';

/**
 * The question about a refused write of the plan, answered in the notice on the page. It used to be answered only
 * in the plan editor window, which the notice opened (removed on 2026-12-07); the rules it kept are read from the
 * kept record. The same answers with the production writer: `OutlineConflictQuestion.realWriter.test.tsx`.
 */
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/data-engine/react.client', () => ({ ...jest.requireActual('@/data-engine/react.client'), discoverLegacyRecovery: () => [] }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));

const OWNER = 'owner';
// A sermon of its own for every case: what was tried for a kept answer is remembered for as long as the page is loaded.
let ID = 'sermon', cases = 0;
const point = (id: string, text: string, extra: object = {}) => ({ id, text, ...extra });
const plan = (introduction: object[], main: object[], conclusion: object[] = []) => ({ introduction, main, conclusion }) as SermonOutline;
// The ancestor both sides started from; this side moved «faith» before «grace»; the other side added «hope».
const base = plan([point('welcome', 'Welcome')], [point('grace', 'Grace'), point('faith', 'Faith')]);
const mine = plan([point('welcome', 'Welcome')], [point('faith', 'Faith'), point('grace', 'Grace')]);
const server = plan([point('welcome', 'Welcome')], [point('grace', 'Grace'), point('faith', 'Faith'), point('hope', 'Hope')]);

const updateSermonOutline = jest.fn<Promise<SermonOutline | null>, unknown[]>();
const writer = { updateSermonOutline } as unknown as Parameters<typeof OutlineConflictQuestion>[0]['writer'];
const plant = (payload: OutlineConflictPayload) =>
  saveDraft<PersistedConflict<OutlineConflictPayload>>(draftKey(OWNER, ID, 'conflict:outlineConflict'), { payload, actualRevision: 0 });
const kept = () => findDraftCopies<PersistedConflict<OutlineConflictPayload>>(OWNER, ID, 'conflict:outlineConflict').map(copy => copy.value.payload);
const ids = (outline: SermonOutline) => [outline.introduction, outline.main, outline.conclusion].map(points => points.map(item => item.id));
const written = () => updateSermonOutline.mock.calls.map(call => ({ outline: ids(call[1] as SermonOutline), base: call[2] as SermonOutline | null, sequence: call[4] as { titleChoice?: unknown } | undefined }));

// `reading`: the device's storage is still being read — the controller has no record to show yet.
// `hidden`: the notice is off the screen (a quiet screen), while the page's controller lives on.
// `retire`: stands in for the controller's own, to make putting the outcome away fail.
function Page({ engineQuestionOpen = false, reading = false, hidden = false, retire }: {
  engineQuestionOpen?: boolean; reading?: boolean; hidden?: boolean; retire?: () => void }) {
  const real = useOutlineConflict(OWNER, ID);
  const recovery = { ...real, ...(reading && { ready: false, record: null }), ...(retire && { retire }) };
  return <div data-testid="page" data-holding={String(real.editing)}>
    {!hidden && <OutlineConflictQuestion sermonId={ID} writer={writer} recovery={recovery} engineQuestionOpen={engineQuestionOpen} />}
  </div>;
}
const confirmKeptPlan = async () => {
  const save = await screen.findByRole('button', { name: 'buttons.save' });
  await act(async () => { fireEvent.click(save); });
};
const review = async () => fireEvent.click(await screen.findByRole('button', { name: 'freshness.reviewAction' }));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

const previousLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
beforeEach(() => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (_: string, _options: LockOptions, callback: LockGrantedCallback) => callback({} as Lock),
  } });
});
afterEach(() => {
  if (previousLocks) Object.defineProperty(navigator, 'locks', previousLocks);
  else Reflect.deleteProperty(navigator, 'locks');
});

beforeEach(() => { ID = `sermon-${cases += 1}`; localStorage.clear(); jest.clearAllMocks(); updateSermonOutline.mockReset().mockResolvedValue(null); });
afterEach(() => { localStorage.clear(); });

it('shows nothing while no refused plan is kept', () => {
  render(<Page />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

describe('a refused change of the plan', () => {
  beforeEach(() => plant({ outline: mine, baseOutline: base, serverOutline: server }));

  it('is announced with one button, and opened shows what would be saved beside what is saved', async () => {
    render(<Page />);
    expect(await screen.findByText('freshness.conflictTitle')).toBeVisible();
    expect(screen.queryByLabelText('dataSync.yourVersion')).not.toBeInTheDocument();

    await review();

    // «Mine» is this side's change laid over the saved plan: the other side's «Hope» is in it (the order is the
    // choice rule's own — `chooseOutlineLocalChanges`).
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('1. Faith 2. Hope 3. Grace');
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('1. Grace 2. Faith 3. Hope');
    expect(updateSermonOutline).not.toHaveBeenCalled();
  });

  it('«keep mine» writes this side\'s changes over the version that was shown, once, and the kept copy leaves when the write is taken', async () => {
    render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });

    expect(written()).toEqual([{ outline: [['welcome'], ['faith', 'hope', 'grace'], []], base: server, sequence: expect.anything() }]);
    expect(updateSermonOutline.mock.calls[0][0]).toBe(ID);
    // An ordinary write: a newer change elsewhere must ask again, not be overridden.
    expect(updateSermonOutline.mock.calls[0][3]).toBeUndefined();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(kept()).toEqual([]);
  });

  it('«take theirs» writes nothing and lets the kept copy go', async () => {
    render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictTakeTheirs'); });

    expect(updateSermonOutline).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(kept()).toEqual([]);
  });

  it('asks again when the plan has changed once more, and keeps one question, not two copies', async () => {
    const newer = plan([], [point('grace', 'Grace'), point('faith', 'Faith'), point('hope', 'Hope'), point('love', 'Love')]);
    updateSermonOutline.mockRejectedValueOnce(new OutlineCollisionError(['grace'], newer, 5));
    render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });

    await waitFor(() => expect(kept()).toHaveLength(1));
    expect(kept()[0]).toMatchObject({ serverOutline: newer });
    expect(kept()[0].resolution).toBeUndefined();
    expect(await screen.findByRole('button', { name: 'freshness.reviewAction' })).toBeVisible();
  });

  it('keeps the choice in sight when the write fails for another reason, and writes it on «Повторить»', async () => {
    updateSermonOutline.mockRejectedValueOnce(new Error('offline'));
    render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('errors.saveOutlineError'));
    expect(kept()).toHaveLength(1);
    expect(kept()[0].resolution).toBe('local');
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('structure.planQuestion.notWritten')).toBeVisible();

    await act(async () => { press('dataSync.retry'); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(2);
    expect([written()[1].outline, written()[1].base]).toEqual([written()[0].outline, written()[0].base]);
    await waitFor(() => expect(kept()).toEqual([]));
  });

  it('offers the other kept copies beside «Повторить»', async () => {
    saveDraft<PersistedConflict<OutlineConflictPayload>>(draftKey(OWNER, ID, 'conflict:outlineConflict', 'other-writer'),
      { payload: { outline: plan([point('welcome', 'Hello')], base.main), baseOutline: base, serverOutline: server }, actualRevision: 0 });
    updateSermonOutline.mockRejectedValueOnce(new Error('offline'));
    render(<Page />);
    await review();
    await act(async () => { press(/conflictKeepMine|useLocalVersion|useWholeLocalStructure/); });

    expect(await screen.findByRole('button', { name: 'dataSync.retry' })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'unsavedDraft.chooseCopy' })).toBeVisible();
  });

  it('takes one answer at a time: the buttons wait while the chosen plan is being written', async () => {
    let finish!: (stored: SermonOutline | null) => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });
    // The choice is kept as made; nothing more can be pressed for it until the write comes back.
    expect(screen.queryByRole('button', { name: 'freshness.conflictKeepMine' })).not.toBeInTheDocument();
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    await act(async () => { finish(null); });
    await waitFor(() => expect(kept()).toEqual([]));
  });

  it('does not take a second answer while the first is being written', async () => {
    // A second copy of a question, kept under its own address (another tab, an earlier refusal).
    saveDraft<PersistedConflict<OutlineConflictPayload>>(draftKey(OWNER, ID, 'conflict:outlineConflict', 'other-writer'),
      { payload: { outline: plan([point('welcome', 'Hello')], base.main), baseOutline: base, serverOutline: server }, actualRevision: 0 });
    let finish!: (stored: SermonOutline | null) => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<Page />);
    await review();
    await act(async () => { press(/conflictKeepMine|useLocalVersion|useWholeLocalStructure/); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);

    // The other copy is offered at once; its answer waits for the first write to come back.
    await review();
    await review();
    const second = () => screen.getByRole('button', { name: /conflictKeepMine|useLocalVersion|useWholeLocalStructure/ });
    expect(second()).toBeDisabled();
    await act(async () => { finish(null); });
    await waitFor(() => expect(second()).toBeEnabled());
  });

  it('keeps the answered copy when the write is refused again and the device cannot store the new question', async () => {
    let refuse!: (error: unknown) => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    const view = render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });
    expect(kept().map(copy => copy.resolution)).toEqual(['local']);

    const full = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Quota full', 'QuotaExceededError'); });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => { refuse(new OutlineCollisionError(['grace'], server, 5)); });
    view.unmount();
    full.mockRestore();

    // The words are still on the device: the answered copy was not taken away for a question that could not be stored.
    expect(kept()).toHaveLength(1);
  });

  it('can be put away for later without answering', async () => {
    render(<Page />);
    await review();
    press('common.collapse');
    expect(screen.queryByLabelText('dataSync.yourVersion')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'freshness.reviewAction' })).toBeVisible();
    expect(kept()).toHaveLength(1);
  });

  it('waits behind a question of the engine\'s own: shown, and not answerable yet', async () => {
    render(<Page engineQuestionOpen />);
    await review();
    expect(screen.getByRole('status')).toHaveTextContent('structure.planQuestion.afterEngineQuestion');
    expect(screen.getByRole('button', { name: 'freshness.conflictKeepMine' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'freshness.conflictTakeTheirs' })).toBeDisabled();
  });
});

describe('one disputed text', () => {
  const renamed = plan([point('welcome', 'A warm welcome')], base.main);
  const saved = plan([point('welcome', 'Greeting')], [...base.main, point('hope', 'Hope')]);
  beforeEach(() => plant({ outline: renamed, baseOutline: base, serverOutline: saved }));

  it('is shown as two texts, not two plans', async () => {
    render(<Page />);
    await review();
    expect(screen.getByText('legacyRecovery.field.title')).toBeVisible();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent(/^A warm welcome$/);
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent(/^Greeting$/);
  });

  it('«keep mine» writes this title into the saved plan, naming the title it replaces', async () => {
    render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });

    const [call] = updateSermonOutline.mock.calls;
    expect((call[1] as SermonOutline).introduction[0].text).toBe('A warm welcome');
    expect(ids(call[1] as SermonOutline)[1]).toEqual(['grace', 'faith', 'hope']);
    expect(call[2]).toEqual(saved);
    expect((call[4] as { titleChoice?: unknown }).titleChoice).toEqual({ target: { kind: 'point', id: 'welcome' }, text: 'Greeting' });
  });

  it('«take theirs» takes the saved title and still writes: the rest of this side\'s plan is kept', async () => {
    render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictTakeTheirs'); });

    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect((updateSermonOutline.mock.calls[0][1] as SermonOutline).introduction[0].text).toBe('Greeting');
    await waitFor(() => expect(kept()).toEqual([]));
  });
});

describe('one disputed reminder among other changes of this side', () => {
  const ancestor = plan([point('welcome', 'Welcome', { note: 'Old reminder' })], [point('grace', 'Grace'), point('faith', 'Faith')]);
  const own = plan([point('welcome', 'Welcome', { note: 'My reminder' })], [point('faith', 'Faith'), point('grace', 'Grace renamed')]);
  const saved = plan([point('welcome', 'Welcome', { note: 'Their reminder' })], [point('grace', 'Grace'), point('faith', 'Faith')]);
  beforeEach(() => plant({ outline: own, baseOutline: ancestor, serverOutline: saved }));

  it('shows the rest of this side\'s changes too: either button writes them', async () => {
    render(<Page />);
    await review();

    expect(screen.getByText('planEditor.note.label')).toBeVisible();
    expect(screen.getByText('structure.planQuestion.restIsWritten')).toBeVisible();
    const [, minePlan] = screen.getAllByLabelText('dataSync.yourVersion');
    expect(minePlan).toHaveTextContent('1. Faith 2. Grace renamed');

    await act(async () => { press('dataSync.useStoredVersion'); });
    const sent = updateSermonOutline.mock.calls[0][1] as SermonOutline;
    expect(sent.introduction[0].note).toBe('Their reminder');
    expect(sent.main.map(item => item.text)).toEqual(['Faith', 'Grace renamed']);
  });

  it('shows only the two texts when the reminder is all this side changed', async () => {
    localStorage.clear();
    plant({ outline: plan([point('welcome', 'Welcome', { note: 'My reminder' })], ancestor.main), baseOutline: ancestor, serverOutline: saved });
    render(<Page />);
    await review();
    expect(screen.queryByText('structure.planQuestion.restIsWritten')).not.toBeInTheDocument();
    expect(screen.getAllByLabelText('dataSync.yourVersion')).toHaveLength(1);
  });
});

describe('the question and what holds it', () => {
  beforeEach(() => plant({ outline: mine, baseOutline: base, serverOutline: server }));

  it('stays open across a moment in which the device\'s storage is still being read', async () => {
    const view = render(<Page />);
    await review();
    expect(screen.getByLabelText('dataSync.yourVersion')).toBeVisible();
    view.rerender(<Page reading />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    view.rerender(<Page />);
    // No second press of «Посмотреть изменения» is needed.
    expect(screen.getByLabelText('dataSync.yourVersion')).toBeVisible();
  });

  it('keeps the copy in hand until its write is back, even with the notice off the screen', async () => {
    let finish!: (stored: SermonOutline | null) => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });
    view.rerender(<Page hidden />);
    expect(screen.getByTestId('page')).toHaveAttribute('data-holding', 'true');

    await act(async () => { finish(null); });
    await waitFor(() => expect(screen.getByTestId('page')).toHaveAttribute('data-holding', 'false'));
    expect(kept()).toEqual([]);
  });

  it('lets go of the lock and keeps the answer in sight when putting the outcome away fails', async () => {
    const retire = jest.fn(() => { throw new Error('storage'); });
    render(<Page retire={retire} />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });

    expect(await screen.findByRole('button', { name: 'dataSync.retry' })).toBeEnabled();
    // Tried once: a failure in putting the outcome away does not send the answer again by itself.
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  });
});

describe('two plans that cannot be combined', () => {
  it('a record without its ancestor is a choice between two whole plans, and says so once opened', async () => {
    plant({ outline: mine, serverOutline: server });
    render(<Page />);
    await review();

    expect(screen.getByText('structure.planQuestion.wholeDescription')).toBeVisible();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('1. Faith 2. Grace');
    expect(screen.getByLabelText('dataSync.yourVersion')).not.toHaveTextContent('Hope');
    await act(async () => { press('planEditor.useWholeLocalStructure'); });
    expect(written()[0]).toMatchObject({ outline: [['welcome'], ['faith', 'grace'], []], base: server });
  });

  it('a refused write of one column does not empty the other sections when its plan is taken whole', async () => {
    // The column wrote only its own section: the other two are empty in the record and in its ancestor.
    const column = plan([], [point('faith', 'Faith'), point('grace', 'Grace')]);
    const columnBase = plan([], [point('grace', 'Grace'), point('faith', 'Faith')]);
    plant({ outline: column, baseOutline: columnBase, serverOutline: server, reviewWhole: true });
    render(<Page />);
    await review();

    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('Welcome');
    await act(async () => { press('planEditor.useWholeLocalStructure'); });
    // The other section stays, and so does «hope», which this side never saw; this side's order of its own points holds.
    expect(written()[0].outline).toEqual([['welcome'], ['faith', 'grace', 'hope'], []]);
  });

  it('a refused write of one column keeps the other sections in the ordinary choice too', async () => {
    const column = plan([], [point('faith', 'Faith'), point('grace', 'Grace')]);
    const columnBase = plan([], [point('grace', 'Grace'), point('faith', 'Faith')]);
    plant({ outline: column, baseOutline: columnBase, serverOutline: server });
    render(<Page />);
    await review();
    await act(async () => { press('freshness.conflictKeepMine'); });
    expect(written()[0].outline).toEqual([['welcome'], ['faith', 'hope', 'grace'], []]);
  });
});

describe('«my plan whole», by points and not by sections', () => {
  const p = point('p', 'Point'), q = point('q', 'Other');

  it('respects this side\'s deletion even when the saved plan has moved that point to another section', () => {
    const ancestor = plan([], [p, q]), own = plan([], [q]), saved = plan([p], [q]);
    expect(ids(wholeOutlineChoice(own, ancestor, saved))).toEqual([[], ['q'], []]);
  });

  it('does not double a point this side moved and rewrote when the saved plan moved it elsewhere', () => {
    const ancestor = plan([], [p, q]), own = plan([], [q], [point('p', 'Rewritten')]), saved = plan([p], [q]);
    const chosen = wholeOutlineChoice(own, ancestor, saved);
    expect(ids(chosen)).toEqual([[], ['q'], ['p']]);
    expect(chosen.conclusion[0].text).toBe('Rewritten');
  });

  it('keeps what was added elsewhere, and drops from it a sub-point this side holds', () => {
    const ancestor = plan([], [p, q]), own = plan([], [q, p]);
    const saved = plan([point('new', 'New', { subPoints: [{ id: 'q', text: 'Other', position: 1 }, { id: 'n1', text: 'Sub', position: 2 }] })], [p, q]);
    const chosen = wholeOutlineChoice(own, ancestor, saved);
    expect(ids(chosen)).toEqual([['new'], ['q', 'p'], []]);
    expect(chosen.introduction[0].subPoints!.map(sub => sub.id)).toEqual(['n1']);
  });

  it('keeps a sub-point added elsewhere under a point this side keeps, after this side\'s own', () => {
    const parent = point('p', 'Point', { subPoints: [{ id: 's1', text: 'Own', position: 4 }] });
    const ancestor = plan([], [parent, q]), own = plan([], [q, parent]);
    const saved = plan([], [point('p', 'Point', { subPoints: [{ id: 's1', text: 'Own', position: 4 }, { id: 's2', text: 'Added elsewhere', position: 9 }] }), q]);
    expect(wholeOutlineChoice(own, ancestor, saved).main[1].subPoints).toEqual([{ id: 's1', text: 'Own', position: 4 }, { id: 's2', text: 'Added elsewhere', position: 5 }]);
    // Two added elsewhere keep the order they are shown in (by position), whatever order the list stores them in.
    const two = plan([], [point('p', 'Point', { subPoints: [{ id: 'later', text: 'Later', position: 9 }, { id: 'sooner', text: 'Sooner', position: 2 }] }), q]);
    expect(wholeOutlineChoice(plan([], [q, point('p', 'Point')]), plan([], [point('p', 'Point'), q]), two).main[1].subPoints!.map(sub => sub.id)).toEqual(['sooner', 'later']);
  });

  it('takes the plan as it was kept when the ancestor is unknown, and treats a known empty ancestor as known', () => {
    const own = plan([], [q]), saved = plan([p], [q]);
    expect(wholeOutlineChoice(own, undefined, saved)).toBe(own);
    expect(ids(wholeOutlineChoice(own, null, saved))).toEqual([['p'], ['q'], []]);
  });
});

it('shows sub-points in the order the boards show them — by position', () => {
  const stored = plan([], [point('p', 'Point', { subPoints: [{ id: 'b', text: 'Second', position: 2 }, { id: 'a', text: 'First', position: 1 }] })]);
  const t = ((key: string) => key) as unknown as Parameters<typeof outlineWords>[1];
  expect(outlineWords(stored, t)).toMatch(/↳ First\n\s+↳ Second/);
});

describe('a choice made and not yet written', () => {
  const chosen = plan([point('welcome', 'Welcome')], [point('faith', 'Faith'), point('grace', 'Grace'), point('hope', 'Hope')]);

  it('is written only on confirmation after the page opens, over the version it was chosen against', async () => {
    plant({ outline: chosen, baseOutline: server, serverOutline: server, resolution: 'local' });
    render(<Page />);
    expect(updateSermonOutline).not.toHaveBeenCalled();
    await confirmKeptPlan();

    await waitFor(() => expect(updateSermonOutline).toHaveBeenCalledTimes(1));
    expect(written()[0]).toMatchObject({ outline: [['welcome'], ['faith', 'grace', 'hope'], []], base: server });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => expect(kept()).toEqual([]));
  });

  it('is tried once per confirmation: mounted again after a failure it is offered, not sent again by itself', async () => {
    plant({ outline: chosen, baseOutline: server, serverOutline: server, resolution: 'local' });
    updateSermonOutline.mockRejectedValue(new Error('offline'));
    // The record lives above the question (in the page's writer); the question itself is mounted anew — another
    // page of the same sermon, a quiet screen ending.
    function TwoMounts({ second }: { second: boolean }) {
      const recovery = useOutlineConflict(OWNER, ID);
      return <>{!second && <OutlineConflictQuestion sermonId={ID} writer={writer} recovery={recovery} engineQuestionOpen={false} />}
        {second && <div><OutlineConflictQuestion sermonId={ID} writer={writer} recovery={recovery} engineQuestionOpen={false} /></div>}</>;
    }
    const view = render(<TwoMounts second={false} />);
    await confirmKeptPlan();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    view.rerender(<TwoMounts second />);
    await act(async () => { await Promise.resolve(); });

    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'dataSync.retry' })).toBeVisible();
  });

  it('waits while a question of the engine\'s own is open', async () => {
    plant({ outline: chosen, baseOutline: server, serverOutline: server, resolution: 'local' });
    render(<Page engineQuestionOpen />);
    await act(async () => { await Promise.resolve(); });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(kept()).toHaveLength(1);
  });
});

describe('a kept answer and the other copies of this sermon', () => {
  const pending: OutlineConflictPayload = { outline: mine, baseOutline: server, serverOutline: server, resolution: 'local' };
  const other = plan([], [point('other', 'Other choice')]);
  const keepOther = (payload: OutlineConflictPayload) =>
    saveDraft(draftKey(OWNER, ID, 'conflict:outlineConflict', 'other'), { payload, actualRevision: 0 });
  const picker = () => screen.getByRole('combobox', { name: 'unsavedDraft.chooseCopy' }) as HTMLSelectElement;
  const choose = (label: string) => fireEvent.change(picker(), {
    target: { value: [...picker().options].find(option => option.text.includes(label))!.value },
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does not turn a failed removal into an offer to retry sending the plan', async () => {
    plant(pending);
    const retire = jest.fn().mockRejectedValueOnce(new Error('Device is full'));
    render(<Page retire={retire} />);
    const remove = await screen.findByRole('button', { name: 'structure.planQuestion.removeCopy' });
    await act(async () => { fireEvent.click(remove); });
    expect(retire).toHaveBeenCalledTimes(1);
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(kept()).toEqual([pending]);
    expect(screen.queryByRole('button', { name: 'dataSync.retry' })).toBeNull();
    expect(screen.getByRole('button', { name: 'structure.planQuestion.removeCopy' })).toBeEnabled();
  });

  it('a replacement at the same address is not removed or sent by a click on the previous answer', async () => {
    plant(pending);
    render(<Page />);
    const remove = await screen.findByRole('button', { name: 'structure.planQuestion.removeCopy' });
    plant({ ...pending, outline: other });
    await act(async () => { fireEvent.click(remove); });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(kept()).toEqual([{ ...pending, outline: other }]);
    expect(screen.getByRole('alert')).toHaveTextContent('Other choice');
  });

  it('dismissing the replacement retires its answer even if storage refused it while another copy was open', async () => {
    const independent = { outline: other, serverOutline: server };
    keepOther(independent);
    plant(pending);
    let refuse!: (error: Error) => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    const view = render(<Page />);
    await confirmKeptPlan();
    await review();
    await review();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('Other choice');

    const full = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => { refuse(new OutlineCollisionError(['faith'], other, 6)); });
    expect(kept()).toContainEqual(pending); // the new question has no durable copy yet
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('Other choice');
    choose('Faith');
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('Other choice');
    await act(async () => { press(/conflictTakeTheirs|useStoredVersion/); });
    view.unmount();
    full.mockRestore();
    expect(kept()).toEqual([independent]);
    await act(async () => { render(<Page />); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  });

  it('does not send a saved answer again when the browser refuses to remove its old copy', async () => {
    plant(pending);
    const denied = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    updateSermonOutline.mockResolvedValueOnce(null).mockRejectedValue(new Error('unexpected replay'));
    await act(async () => { render(<Page />); });
    await confirmKeptPlan();
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect(kept()).toEqual([pending]);
    expect(screen.getByRole('alert')).toHaveTextContent('Faith');
    expect(screen.getByRole('alert')).toHaveTextContent('structure.planQuestion.cannotRemove');
    denied.mockRestore();
    await act(async () => { press('structure.planQuestion.removeCopy'); });
    expect(kept()).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  });

  it('leaves a new answer written at the same address after removal was refused', async () => {
    plant(pending);
    const denied = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    updateSermonOutline.mockResolvedValueOnce(null).mockRejectedValue(new Error('unexpected replay'));
    await act(async () => { render(<Page />); });
    await confirmKeptPlan();
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    denied.mockRestore();
    plant({ ...pending, outline: other });
    // The other window wrote before we clicked and its storage event has not reached us.
    await act(async () => { press('structure.planQuestion.removeCopy'); });
    expect(kept()).toEqual([{ ...pending, outline: other }]);
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    await confirmKeptPlan();
    expect(written().map(item => item.outline)).toEqual([ids(mine), ids(other)]);
    expect(screen.getByRole('button', { name: 'dataSync.retry' })).toBeEnabled();
    updateSermonOutline.mockResolvedValueOnce(null);
    await act(async () => { press('dataSync.retry'); });
    expect(kept()).toEqual([]);
    expect(findDraftCopies(OWNER, ID, 'comparison-retirement:outlineConflict')).toHaveLength(0);
  });

  it('does not replay a dismissed answer if all storage changes including removal are denied', async () => {
    plant(pending);
    const denied = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    const full = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    updateSermonOutline.mockRejectedValueOnce(new OutlineCollisionError(['faith'], other, 6))
      .mockRejectedValue(new Error('unexpected replay'));
    const view = render(<Page />);
    await confirmKeptPlan();
    await review();
    await act(async () => { press(/conflictTakeTheirs|useStoredVersion/); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect(kept()).toEqual([pending]);
    view.unmount();
    await act(async () => { render(<Page />); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Faith');
    denied.mockRestore();
    full.mockRestore();
    await act(async () => { press('structure.planQuestion.removeCopy'); });
    expect(kept()).toEqual([]);
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  });

  it.each(['newest', 'older'])('removing the %s blocked copy leaves the other question intact', async order => {
    const independent = { outline: other, serverOutline: server };
    if (order === 'newest') { keepOther(independent); plant(pending); }
    else { keepOther(pending); plant(independent); }
    const key = draftKey(OWNER, ID, 'conflict:outlineConflict', order === 'newest' ? undefined : 'other');
    const untouched = draftKey(OWNER, ID, 'conflict:outlineConflict', order === 'newest' ? 'other' : undefined);
    const original = localStorage.getItem(untouched);
    const remove = Storage.prototype.removeItem;
    const denied = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, id) {
      if (id === key) throw new DOMException('blocked', 'SecurityError');
      remove.call(this, id);
    });
    updateSermonOutline.mockResolvedValueOnce(null).mockRejectedValue(new Error('unexpected replay'));
    const view = render(<Page />);
    if (order === 'older') {
      await review();
      await act(async () => { choose('Faith'); });
    }
    await confirmKeptPlan();
    await waitFor(() => expect(updateSermonOutline).toHaveBeenCalledTimes(1));
    if (!screen.queryByText('structure.planQuestion.cannotRemove')) {
      if (!screen.queryByRole('combobox')) await review();
      await act(async () => { choose('Faith'); });
    }
    expect(screen.getByRole('alert')).toHaveTextContent('Faith');
    expect(localStorage.getItem(untouched)).toEqual(original);
    denied.mockRestore();
    await act(async () => { press('structure.planQuestion.removeCopy'); });
    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(untouched)).toEqual(original);
    view.unmount();
    await act(async () => { render(<Page />); });
    await review();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('Other choice');
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  });

  it('removes one physical copy at a time when two equivalent answered copies could not be removed', async () => {
    keepOther(pending);
    plant(pending);
    const denied = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    updateSermonOutline.mockResolvedValueOnce(null).mockRejectedValue(new Error('unexpected replay'));
    await act(async () => { render(<Page />); });
    await confirmKeptPlan();
    const receipts = () => findDraftCopies(OWNER, ID, 'comparison-retirement:outlineConflict');
    expect(receipts()).toHaveLength(2);
    denied.mockRestore();
    await act(async () => { press('structure.planQuestion.removeCopy'); });
    expect(kept()).toEqual([pending]);
    expect(receipts()).toHaveLength(1);
    await act(async () => { press('structure.planQuestion.removeCopy'); });
    expect(kept()).toEqual([]);
    expect(receipts()).toHaveLength(0);
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  });

  it.each(['absent', 'denied'])('asks before resuming when browser locks are %s and saves only on confirmation', async failure => {
    plant(pending);
    const unavailable = failure === 'absent' ? undefined : { request: () => Promise.reject(new Error('denied')) };
    Object.defineProperty(navigator, 'locks', { configurable: true, value: unavailable });
    await act(async () => { render(<Page />); });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(screen.getByText('structure.planQuestion.confirmResume')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Faith');
    await act(async () => { press('buttons.save'); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect(kept()).toEqual([]);
  });

  it('does not send an unverified answer when storage stops responding or another tab has already removed it', async () => {
    plant(pending);
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    await act(async () => { render(<Page />); });
    const denied = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('no storage'); });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(screen.getByRole('alert')).toHaveTextContent('Faith');
    await act(async () => { press('buttons.save'); });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Faith');
    denied.mockRestore();
    localStorage.removeItem(draftKey(OWNER, ID, 'conflict:outlineConflict'));
    // The storage event has not arrived yet.
    await act(async () => { press('buttons.save'); });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('waits for a tab writing this answer and does not replay its removed copy on wake', async () => {
    plant(pending);
    let released!: () => void;
    Object.defineProperty(navigator, 'locks', { configurable: true, value: {
      request: async (_: string, options: LockOptions, callback: LockGrantedCallback) => {
        if (options.ifAvailable) return callback(null);
        await new Promise<void>(resolve => { released = resolve; });
        return callback({} as Lock);
      },
    } });
    await act(async () => { render(<Page />); });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('structure.planQuestion.anotherTab');
    await act(async () => {
      localStorage.removeItem(draftKey(OWNER, ID, 'conflict:outlineConflict'));
      window.dispatchEvent(new StorageEvent('storage'));
      released();
    });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers one retry for exact copies of one decision and retires both after one successful write', async () => {
    keepOther(pending);
    plant(pending);
    updateSermonOutline.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { render(<Page />); });
    await confirmKeptPlan();
    expect(kept()).toHaveLength(2);
    expect(screen.queryByRole('combobox')).toBeNull();
    await act(async () => { press('dataSync.retry'); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(2);
    expect(kept()).toEqual([]);
  });

  it('shows both chosen copies while sending one, without conflating equal words with different ancestors', async () => {
    keepOther({ ...pending, baseOutline: other });
    plant(pending);
    let finish!: () => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(null); }));
    await act(async () => { render(<Page />); });
    await confirmKeptPlan();
    expect(screen.getByRole('status')).toHaveTextContent('structure.planQuestion.writing');
    expect(picker().options).toHaveLength(2);
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    await confirmKeptPlan();
    expect(written().map(call => call.base)).toEqual([server, other]);
    expect(kept()).toEqual([]);
  });

  it('can keep a second choice during a long wait but sends it only after the first outcome', async () => {
    jest.useFakeTimers();
    keepOther({ outline: other, serverOutline: server });
    plant(pending);
    let finish!: () => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(null); }));
    await act(async () => { render(<Page />); });
    await confirmKeptPlan();
    act(() => { jest.advanceTimersByTime(60_000); });
    choose('Other choice');
    await review();
    press('planEditor.useWholeLocalStructure');
    expect(kept().map(copy => copy.resolution)).toEqual(['local', 'local']);
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect(picker().options).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent('structure.planQuestion.waiting');
    await act(async () => { finish(); });
    expect(written().map(call => call.outline)).toEqual([ids(mine), ids(other)]);
    expect(kept()).toEqual([]);
  });

  it('checks the stored answer after obtaining the lock even when the storage event has not arrived', async () => {
    plant(pending);
    Object.defineProperty(navigator, 'locks', { configurable: true, value: {
      request: async (_: string, _options: LockOptions, callback: LockGrantedCallback) => {
        localStorage.removeItem(draftKey(OWNER, ID, 'conflict:outlineConflict'));
        return callback({} as Lock);
      },
    } });
    await act(async () => { render(<Page />); });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains a missing acknowledgement, keeps other copies reachable, and receives the late refusal once', async () => {
    jest.useFakeTimers();
    keepOther({ outline: other, serverOutline: server });
    plant(pending);
    let refuse!: (error: Error) => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    await act(async () => { render(<Page />); });
    await confirmKeptPlan();
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(screen.getByRole('status')).toHaveTextContent('structure.planQuestion.waiting');
    expect(picker()).toBeEnabled();
    choose('Other choice');
    await review();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('Other choice');
    expect(screen.getByRole('button', { name: 'planEditor.useWholeLocalStructure' })).toBeEnabled();
    await act(async () => { refuse(new OutlineCollisionError(['faith'], other, 6)); });
    expect(screen.getByRole('button', { name: 'planEditor.useWholeLocalStructure' })).toBeEnabled();
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    expect(kept().map(copy => copy.resolution)).toEqual([undefined, undefined]);
  });
});

it('shows the waiting answer and the other choice inside the page provider, even after a quiet remount', async () => {
  const pending: OutlineConflictPayload = { outline: mine, baseOutline: server, serverOutline: server, resolution: 'local' };
  saveDraft(draftKey(OWNER, ID, 'conflict:outlineConflict', 'other'), { payload: { ...pending, outline: base }, actualRevision: 0 });
  plant(pending);
  let finish!: () => void;
  updateSermonOutline.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(null); }));
  function Host() {
    const recovery = useOutlineConflict(OWNER, ID);
    type Props = Parameters<typeof OutlineWriteRecovery>[0];
    return <OutlineWriteRecovery owner={OWNER} sermonId={ID} recovery={recovery} writer={writer as Props['writer']}
      document={{ data: { userId: OWNER } } as unknown as Props['document']}>{null}</OutlineWriteRecovery>;
  }
  const view = render(<Host />);
  await act(async () => {});
  await confirmKeptPlan();
  expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status')).toHaveTextContent('structure.planQuestion.writing');
  expect(screen.getByRole('combobox')).toBeVisible();
  view.unmount();
  await act(async () => { render(<Host />); });
  expect(screen.getByRole('status')).toHaveTextContent('structure.planQuestion.writing');
  expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); });
  expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  await confirmKeptPlan();
  expect(updateSermonOutline).toHaveBeenCalledTimes(2);
  expect(kept()).toEqual([]);
});
