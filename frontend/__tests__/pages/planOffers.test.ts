import { arrangePointOffers, cellsAskingForTime, type PlanOfferSource, type PointText } from '@/(pages)/(private)/sermons/[id]/plan/planOffers';

/**
 * WHAT A POINT SHOWS OF THE TEXTS THAT ARE NOT IN THE PLAN (owner, 2026-12-21: «одна и та же мысль стоит дважды»,
 * «проблема мерджа решается с помощью таймлайна»).
 */
const at = (ms: number) => ({ earliestMs: ms, latestMs: ms });
const text = (over: Partial<PointText> = {}): PointText => ({
  visible: { p: 'Saved words' }, saved: { p: 'Saved words' }, savedTimes: { p: at(100) }, writing: false, unsaved: false, ...over,
});
const source = (over: Partial<PlanOfferSource> = {}): PlanOfferSource => ({
  id: 'one', pointId: 'p', kind: 'device', cells: { p: 'Other words' }, retire: jest.fn(), ...over,
});
const told = ({ shown, quiet }: ReturnType<typeof arrangePointOffers>) => ({ shown: shown?.order, quiet: quiet.map(({ order }) => order) });

describe('time decides', () => {
  it.each([
    ['written after the saved ones', { times: { p: at(200) } }, { shown: 'later', quiet: [] }],
    ['written before the saved ones', { times: { p: at(50) } }, { shown: undefined, quiet: ['earlier'] }],
    ['begun from the words that are saved', { openings: { p: 'Saved words' }, times: { p: at(50) } }, { shown: 'later', quiet: [] }],
    ['asked for over the words that stand', { kind: 'ai' as const, latest: true }, { shown: 'later', quiet: [] }],
    ['kept without a time', {}, { shown: 'unknown', quiet: [] }],
  ])('words %s', (_name, over, expected) => {
    expect(told(arrangePointOffers([source(over)], text()))).toEqual(expected);
  });

  it('asks when the saved words have no time of their own', () => {
    expect(told(arrangePointOffers([source({ times: { p: at(200) } })], text({ savedTimes: { p: null } })))).toEqual({ shown: 'unknown', quiet: [] });
  });

  it('puts words left from an earlier visit behind the words typed in this one', () => {
    const offers = arrangePointOffers([source({ times: { p: at(200) } })], text({ visible: { p: 'Typed now' }, unsaved: true }));
    expect(told(offers)).toEqual({ shown: undefined, quiet: ['earlier'] });
  });

  it('shows one text: the newest of two later ones stands, the other waits in a line', () => {
    const { shown, quiet } = arrangePointOffers([
      source({ id: 'a', cells: { p: 'Second try' }, times: { p: at(200) } }),
      source({ id: 'b', cells: { p: 'Third try' }, times: { p: at(300) } }),
    ], text());
    expect(shown?.cells).toEqual({ p: 'Third try' });
    expect(quiet.map(({ cells }) => cells.p)).toEqual(['Second try']);
  });
});

describe('the same words are one text', () => {
  /** His case: the answer of the AI lay on the device as an unsaved draft and on the server as an answer nobody took. */
  it('merges the answer of the AI with the draft it became, and one press answers for both', () => {
    const answer = source({ id: 'ai', kind: 'ai', cells: { p: '**Example:** he waits' }, latest: true, fresh: true });
    const draft = source({ id: 'draft', cells: { p: '**Example:**\n\n- he waits' }, times: { p: at(200) } });
    const { shown, quiet } = arrangePointOffers([draft, answer], text());
    expect(shown).toMatchObject({ kind: 'ai', order: 'later', fresh: true });
    expect(quiet).toEqual([]);
    shown?.retire();
    expect(answer.retire).toHaveBeenCalledWith(['p']);
    expect(draft.retire).toHaveBeenCalledWith(['p']);
  });

  it('offers nothing that the point shows already, however it is typed', () => {
    expect(arrangePointOffers([source({ cells: { p: '- Saved words' } })], text({ visible: { p: '* Saved words' } }))).toEqual({ quiet: [] });
  });

  it('closes a passed-over answer of the AI with the one that was shown, and leaves typed words alone', () => {
    const older = source({ id: 'older', kind: 'ai', cells: { p: 'Older answer' }, times: { p: at(50) } });
    const typed = source({ id: 'typed', cells: { p: 'Typed long ago' }, times: { p: at(40) } });
    const { shown, quiet } = arrangePointOffers([older, typed, source({ id: 'new', kind: 'ai', cells: { p: 'New answer' }, latest: true })], text());
    expect(quiet).toHaveLength(2);
    shown?.retire();
    expect(older.retire).toHaveBeenCalled();
    expect(typed.retire).not.toHaveBeenCalled();
  });
});

describe('a point that is being written', () => {
  const answer = source({ kind: 'ai', latest: true });
  it('is not taken from under the pen: the new text says that it is here', () => {
    expect(told(arrangePointOffers([answer], text({ writing: true })))).toEqual({ shown: undefined, quiet: ['later'] });
  });
  it('shows the text he asked to see, an earlier one too', () => {
    const early = source({ times: { p: at(50) } });
    const [quiet] = arrangePointOffers([early], text()).quiet;
    expect(told(arrangePointOffers([early], text({ opened: quiet.id })))).toEqual({ shown: 'earlier', quiet: [] });
    expect(told(arrangePointOffers([answer], text({ writing: true, opened: arrangePointOffers([answer], text()).shown?.id })))).toEqual({ shown: 'later', quiet: [] });
  });
});

describe('a point of several cells', () => {
  const cells = { p: 'Same', s1: 'New first', s2: 'New second' };
  const point = text({ visible: { p: 'Same', s1: 'First', s2: 'Second' }, saved: { p: 'Same', s1: 'First', s2: 'Second' }, savedTimes: { s1: at(100), s2: at(300) } });

  it('carries only the cells that would change', () => {
    expect(arrangePointOffers([source({ kind: 'ai', latest: true, cells })], point).shown?.cells).toEqual({ s1: 'New first', s2: 'New second' });
  });
  it('keeps an answer of the AI whole, and splits typed cells by their own time', () => {
    const times = { s1: at(200), s2: at(200) };
    expect(told(arrangePointOffers([source({ kind: 'ai', cells, times })], point))).toEqual({ shown: 'later', quiet: [] });
    const typed = arrangePointOffers([source({ cells, times })], point);
    expect(typed.shown?.cells).toEqual({ s1: 'New first' });
    expect(typed.quiet.map((offer) => offer.cells)).toEqual([{ s2: 'New second' }]);
  });
});

it('reads the time of the saved words only where the order depends on it', () => {
  const saved = { p: 'Saved words', s1: 'First', s2: 'Second' };
  const times = { p: at(1), s1: at(1), s2: at(1) };
  expect(cellsAskingForTime(source({ cells: { p: 'Saved words', s1: 'Other', s2: 'Other' }, times, openings: { s2: 'Second' } }), saved)).toEqual(['s1']);
  expect(cellsAskingForTime(source({ cells: { s1: 'Other' } }), saved)).toEqual([]);
  expect(cellsAskingForTime(source({ cells: { s1: 'Other' }, times, latest: true }), saved)).toEqual([]);
});
