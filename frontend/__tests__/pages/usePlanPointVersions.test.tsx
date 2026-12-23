import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

import { PlanVersionTurn } from '@/(pages)/(private)/sermons/[id]/plan/PlanPointVersions';
import { usePlanPointVersions, type ShownVersions } from '@/(pages)/(private)/sermons/[id]/plan/usePlanPointVersions';
import { readSavedPlanCellTimes } from '@/data-engine/react.client';

import type { PlanOfferSource } from '@/(pages)/(private)/sermons/[id]/plan/planVersions';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }));
jest.mock('@/data-engine/react.client', () => ({
  readSavedPlanCellTimes: jest.fn(),
  laterPlanWords: jest.requireActual('@/data-engine/planCellTimes.client').laterPlanWords,
}));
jest.mock('@/data-engine/source.client', () => ({}));

const at = (ms: number) => ({ earliestMs: ms, latestMs: ms });
const mockTimes = readSavedPlanCellTimes as jest.MockedFunction<typeof readSavedPlanCellTimes>;
/** Words typed at the moment 20 and left on this device. */
const left = (): PlanOfferSource => ({ id: 'draft', pointId: 'p', kind: 'device', cells: { p: 'Left words' }, times: { p: at(20) }, retire: jest.fn() });
const answer = (id: string, words: string, madeAtMs: number, over: Partial<PlanOfferSource> = {}): PlanOfferSource =>
  ({ id, pointId: 'p', kind: 'ai', cells: { p: words }, latest: true, fresh: true, madeAtMs, retire: jest.fn(), ...over });

type Page = { sources: PlanOfferSource[]; saved?: string; visible?: string; revision?: number; writing?: boolean; laid?: Record<string, { nodeIds: string[]; end: () => void }>;
  /** The cell of a sub-point: the saved words, and the ones the screen shows. */
  sub?: [string, string] };
const take = jest.fn(async (_pointId: string, _cells: Record<string, string>) => true);
const lay = jest.fn(async (_pointId: string, _cells: Record<string, string>) => true);
const save = jest.fn(async () => true);
let point: ShownVersions | undefined;

/** One point of a plan screen: the turner, the Save, a pencil and the words that are shown. */
function Point({ sources, saved = 'Saved words', visible = saved, revision = 1, writing = false, laid, sub }: Page) {
  const [open, setOpen] = useState(writing);
  const { versions, actions, question } = usePlanPointVersions({
    sermonId: 's', revision, sources, laid, saved: { p: saved, ...(sub && { sub: sub[0] }) }, visible: { p: visible, ...(sub && { sub: sub[1] }) },
    cellsOf: () => sub ? ['p', 'sub'] : ['p'], isWriting: () => open,
    isUnsaved: (id) => id === 'sub' ? sub![0] !== sub![1] : visible !== saved, take, lay, setWriting: (_ids, next) => setOpen(next),
  });
  point = versions.p;
  return <>
    {point && <PlanVersionTurn pointId="p" versions={point} actions={actions} />}
    <button type="button" onClick={() => void actions.decide('p', save)}>Save</button>
    <button type="button" onClick={() => void actions.write('p', 'p')}>Pencil</button>
    <p data-testid="open">{String(open)}</p>
    {question}
  </>;
}
const button = (name: RegExp | string) => screen.getByRole('button', { name });
const press = async (name: RegExp | string) => { await act(async () => { fireEvent.click(button(name)); }); };
/** Where he stands: «2/3 New answer», with a mark when the difference is shown. */
const where = () => point && `${point.at + 1}/${point.list.length} ${point.shown.cells.p ?? point.shown.kind}${point.compared ? ' ±' : ''}`;

beforeEach(() => { jest.clearAllMocks(); point = undefined; });

describe('when the saved words were written', () => {
  it('is read anew with every version of the document: words that came back were written when they came back', async () => {
    mockTimes.mockResolvedValueOnce({ p: at(10) }).mockResolvedValueOnce({ p: at(30) }).mockResolvedValueOnce({ p: at(40) });
    const sources = [left()];
    const view = render(<Point sources={sources} saved="A" />);
    await waitFor(() => expect(where()).toBe('2/2 Left words ±'));
    view.rerender(<Point sources={sources} saved="B" revision={2} />);
    await waitFor(() => expect(where()).toBe('2/2 standing'));
    // The first words again, on another device, at the moment 40.
    view.rerender(<Point sources={sources} saved="A" revision={3} />);
    await waitFor(() => expect(mockTimes).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(where()).toBe('2/2 standing'));
  });

  it('is read anew when the same words come in a later version: this page never saw the ones between', async () => {
    mockTimes.mockResolvedValueOnce({ p: at(10) }).mockResolvedValueOnce({ p: at(40) });
    const sources = [left()];
    const view = render(<Point sources={sources} saved="A" />);
    await waitFor(() => expect(where()).toBe('2/2 Left words ±'));
    view.rerender(<Point sources={sources} saved="A" revision={3} />);
    await waitFor(() => expect(where()).toBe('2/2 standing'));
  });
});

describe('turning the versions over', () => {
  it('starts at the new text, shows each as a text, and the difference only when he asks for it', async () => {
    render(<Point sources={[answer('a', 'First answer', 1), answer('b', 'Second answer', 2)]} />);
    expect(where()).toBe('3/3 Second answer');
    await press('plan.versions.earlier');
    expect(where()).toBe('2/3 First answer');
    await press(/plan\.versions\.difference/);
    expect(where()).toBe('2/3 First answer ±');
    await press('plan.versions.earlier');
    expect(where()).toBe('1/3 standing');
    await press('plan.versions.later');
    expect(where()).toBe('2/3 First answer');
    expect([take, lay, save].some((each) => each.mock.calls.length)).toBe(false);
  });

  it('stays where he turned to while the screen is drawn again, and goes to a text that has just come', async () => {
    const first = answer('a', 'First answer', 1);
    const view = render(<Point sources={[first]} />);
    await press('plan.versions.earlier');
    view.rerender(<Point sources={[{ ...first }]} />);
    expect(where()).toBe('1/2 standing');
    view.rerender(<Point sources={[first, answer('b', 'Second answer', 2)]} />);
    expect(where()).toBe('3/3 Second answer');
  });

  it('leaves the point to him while he writes in it: a text that comes only adds to the count', async () => {
    const view = render(<Point sources={[]} writing />);
    expect(point).toBeUndefined();
    view.rerender(<Point sources={[answer('a', 'First answer', 1)]} writing />);
    expect(where()).toBe('1/2 standing');
    // Turning closes the editor; what he has typed stays in the cell, unsaved.
    await press('plan.versions.later');
    expect(where()).toBe('2/2 First answer');
    expect(screen.getByTestId('open')).toHaveTextContent('false');
  });
});

describe('one Save decides', () => {
  it('saves the version on the screen, and the others are over', async () => {
    const [first, second] = [answer('a', 'First answer', 1), answer('b', 'Second answer', 2)];
    render(<Point sources={[first, second]} />);
    await press('plan.versions.earlier');
    await press('Save');
    expect(take.mock.calls).toEqual([['p', { p: 'First answer' }]]);
    expect(first.retire).toHaveBeenCalled();
    expect(second.retire).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the text that stands without writing it again', async () => {
    const first = answer('a', 'First answer', 1);
    render(<Point sources={[first]} />);
    await press('plan.versions.earlier');
    await press('Save');
    expect(first.retire).toHaveBeenCalled();
    expect(take).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('saves his unsaved words when they are the ones he chose, and closes nothing when they could not be saved', async () => {
    const first = answer('a', 'First answer', 1, { passed: true });
    render(<Point sources={[first]} visible="Typed now" />);
    expect(where()).toBe('3/3 standing');
    save.mockResolvedValueOnce(false);
    await press('Save');
    expect(first.retire).not.toHaveBeenCalled();
    await press('Save');
    expect(save).toHaveBeenCalledTimes(2);
    expect(first.retire).toHaveBeenCalledTimes(1);
  });

  it('closes nothing when the words could not be put into the point', async () => {
    const first = answer('a', 'First answer', 1);
    take.mockResolvedValueOnce(false);
    render(<Point sources={[first]} />);
    await press('Save');
    expect(first.retire).not.toHaveBeenCalled();
    expect(where()).toBe('2/2 First answer');
  });

  it('saves once, however often it is pressed, and holds the version he pressed on until it is done', async () => {
    let finish!: (kept: boolean) => void;
    take.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = answer('a', 'First answer', 1);
    const view = render(<Point sources={[first]} />);
    await press('Save');
    await press('Save');
    // His words are in the point already; the source has not left yet.
    view.rerender(<Point sources={[]} saved="Saved words" visible="First answer" />);
    expect(point).toMatchObject({ settling: true, shown: { cells: { p: 'First answer' } }, standing: { p: 'Saved words' } });
    await act(async () => { finish(true); });
    expect(take).toHaveBeenCalledTimes(1);
    expect(first.retire).toHaveBeenCalledTimes(1);
    expect(point).toBeUndefined();
  });

  it('saves with the version the words he has typed in a cell it does not touch: both are on the screen', async () => {
    render(<Point sources={[answer('a', 'New answer', 1)]} sub={['Saved step', 'Typed step']} />);
    expect(where()).toBe('3/3 New answer ±');
    await press(/plan\.versions\.difference/);
    await press('Save');
    // Nothing typed goes: there is nothing to ask about.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(take.mock.calls).toEqual([['p', { p: 'New answer', sub: 'Typed step' }]]);
  });

  it('does not close an answer that came while he was writing: he has not seen it', async () => {
    const seen = answer('a', 'Seen answer', 1, { passed: true }), unseen = answer('b', 'Unseen answer', 2);
    const view = render(<Point sources={[{ ...seen, passed: false }]} />);
    expect(where()).toBe('2/2 Seen answer');
    view.unmount();
    render(<Point sources={[seen, unseen]} visible="Typed now" writing />);
    await press('Save');
    expect(save).toHaveBeenCalledTimes(1);
    expect(unseen.retire).not.toHaveBeenCalled();
  });
});

describe('words typed by hand', () => {
  beforeEach(() => mockTimes.mockResolvedValue({ p: at(10) }));

  it('do not go with the others without a question', async () => {
    const [mine, given] = [left(), answer('a', 'New answer', 30)];
    render(<Point sources={[mine, given]} />);
    await waitFor(() => expect(where()).toBe('3/3 New answer'));
    await press('Save');
    expect(await screen.findByRole('dialog', { name: 'plan.versions.discard.title' })).toBeInTheDocument();
    await press('plan.versions.discard.keep');
    expect(take).not.toHaveBeenCalled();
    expect(mine.retire).not.toHaveBeenCalled();

    await press('Save');
    await press('plan.versions.discard.confirm');
    await waitFor(() => expect(take).toHaveBeenCalledTimes(1));
    expect(mine.retire).toHaveBeenCalled();
  });

  it('go without a question when he sees them go line by line, and with one when he looks at the new text alone', async () => {
    render(<Point sources={[answer('a', 'New answer', 30)]} visible="Typed now" />);
    expect(where()).toBe('3/3 New answer ±');
    await press(/plan\.versions\.difference/);
    await press('Save');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await press('plan.versions.discard.keep');
    await press(/plan\.versions\.difference/);
    await press('Save');
    expect(take).toHaveBeenCalledTimes(1);
  });

  it('are not answered for by a question about other words', async () => {
    const [mine, given] = [left(), answer('a', 'New answer', 30)];
    const view = render(<Point sources={[mine, given]} />);
    await waitFor(() => expect(where()).toBe('3/3 New answer'));
    await press('Save');
    await screen.findByRole('dialog');
    view.rerender(<Point sources={[{ ...mine, cells: { p: 'Words that came later' } }, given]} />);
    await press('plan.versions.discard.confirm');
    expect(take).not.toHaveBeenCalled();
    expect(mine.retire).not.toHaveBeenCalled();
  });
});

it('a question about his words is not an answer for words that came under them meanwhile', async () => {
  mockTimes.mockResolvedValue({ p: at(10) });
  const sources = [left(), answer('a', 'New answer', 30)];
  const view = render(<Point sources={sources} />);
  await waitFor(() => expect(where()).toBe('3/3 New answer'));
  await press('Save');
  await screen.findByRole('dialog');
  // The other device has written the same cell while he was reading the question.
  view.rerender(<Point sources={sources} saved="Words of the other device" revision={2} />);
  await waitFor(() => expect(point?.standing).toEqual({ p: 'Words of the other device' }));
  await press('plan.versions.discard.confirm');
  expect(take).not.toHaveBeenCalled();
});

it('a question over the saved text is void when that text itself has changed meanwhile', async () => {
  const typed = answer('a', 'New answer', 1, { passed: true });
  const view = render(<Point sources={[typed]} visible="Typed now" />);
  await press('plan.versions.earlier');
  await press('plan.versions.earlier');
  expect(where()).toBe('1/3 Saved words');
  await press('Save');
  await screen.findByRole('dialog');
  view.rerender(<Point sources={[typed]} visible="Typed now" saved="Words of the other device" revision={2} />);
  await press('plan.versions.discard.confirm');
  expect(take).not.toHaveBeenCalled();
});

describe('the pencil on a version', () => {
  it('lays its words into the point unsaved and opens them for writing', async () => {
    const first = answer('a', 'New answer', 1);
    render(<Point sources={[first]} />);
    await press('Pencil');
    expect(lay.mock.calls).toEqual([['p', { p: 'New answer' }]]);
    expect(screen.getByTestId('open')).toHaveTextContent('true');
    expect(first.retire).not.toHaveBeenCalled();
  });

  it('opens nothing when the words could not be laid, and asks before it covers words typed by hand', async () => {
    lay.mockResolvedValueOnce(false);
    const first = answer('a', 'New answer', 1);
    const view = render(<Point sources={[first]} />);
    await press('Pencil');
    expect(screen.getByTestId('open')).toHaveTextContent('false');
    view.rerender(<Point sources={[first]} visible="Typed now" />);
    await press('Pencil');
    expect(await screen.findByRole('dialog', { name: 'plan.versions.discard.title' })).toBeInTheDocument();
    expect(lay).toHaveBeenCalledTimes(1);
  });

  it('keeps the saved text a turn away, and the Save of either ends the matter', async () => {
    const end = jest.fn();
    render(<Point sources={[]} visible="New answer" laid={{ p: { nodeIds: ['p'], end } }} />);
    expect(where()).toBe('2/2 standing');
    await press('plan.versions.earlier');
    expect(where()).toBe('1/2 Saved words');
    // The words over it are the AI's, not his: they go without a question.
    await press('Save');
    expect(take.mock.calls).toEqual([['p', { p: 'Saved words' }]]);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('keeps the saved text a turn away under words left on this device too, until he saves', async () => {
    mockTimes.mockResolvedValue({ p: at(10) });
    const view = render(<Point sources={[left()]} />);
    await waitFor(() => expect(where()).toBe('2/2 Left words ±'));
    await press('Pencil');
    // Laid, they read like the point itself: the draft is no other text any more.
    view.rerender(<Point sources={[left()]} visible="Left words" />);
    expect(where()).toBe('2/2 standing');
    await press('plan.versions.earlier');
    expect(where()).toBe('1/2 Saved words');
    await press('plan.versions.later');
    await press('Save');
    expect(save).toHaveBeenCalledTimes(1);
    view.rerender(<Point sources={[]} saved="Left words" />);
    expect(point).toBeUndefined();
    // What he types afterwards is ordinary typing.
    view.rerender(<Point sources={[]} saved="Left words" visible="Left words and more" />);
    expect(point).toBeUndefined();
  });

  it('spares him the question only for the cells where the words of the AI stand', async () => {
    const [laid, given] = [{ p: { nodeIds: ['p'], end: jest.fn() } }, answer('b', 'Other answer', 2, { cells: { sub: 'Step of the AI' } })];
    render(<Point sources={[given]} visible="New answer" laid={laid} sub={['Saved step', 'Typed step']} />);
    if (point?.compared) await press(/plan\.versions\.difference/);
    expect(point?.shown.from).toEqual(['b']);
    await press('Pencil');
    expect(await screen.findByRole('dialog', { name: 'plan.versions.discard.title' })).toBeInTheDocument();
    await press('plan.versions.discard.keep');
    await press('Save');
    expect(await screen.findByRole('dialog', { name: 'plan.versions.discard.title' })).toBeInTheDocument();
    expect([lay, take].map((write) => write.mock.calls)).toEqual([[], []]);
  });

  it('closes the answer he wrote in when he saves his words, though they no longer read like it', async () => {
    const first = answer('a', 'New answer', 1);
    const view = render(<Point sources={[first]} />);
    await press('Pencil');
    view.rerender(<Point sources={[{ ...first, passed: true }]} visible="New answer, mine" />);
    expect(where()).toBe('3/3 standing');
    await press('Save');
    expect(save).toHaveBeenCalledTimes(1);
    expect(first.retire).toHaveBeenCalledTimes(1);
  });
});
