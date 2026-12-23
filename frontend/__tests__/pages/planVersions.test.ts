import { arrangePointVersions, cellsAskingForTime, type PlanOfferSource, type PointText } from '@/(pages)/(private)/sermons/[id]/plan/planVersions';

/**
 * THE TEXTS OF A POINT STAND IN THE ORDER THEY WERE MADE (owner, 2026-12-21: «проблема мерджа решается с помощью
 * таймлайна»; 2026-12-22, from the board: «листать во времени»).
 */
const at = (ms: number) => ({ earliestMs: ms, latestMs: ms });
const text = (over: Partial<PointText> = {}): PointText => ({
  visible: { p: 'Saved words' }, saved: { p: 'Saved words' }, savedTimes: { p: at(100) }, unsaved: false, ...over,
});
const source = (over: Partial<PlanOfferSource> = {}): PlanOfferSource => ({
  id: 'one', pointId: 'p', kind: 'device', cells: { p: 'Other words' }, retire: jest.fn(), ...over,
});
const answer = (over: Partial<PlanOfferSource> = {}) => source({ id: 'ai', kind: 'ai', cells: { p: 'New answer' }, latest: true, ...over });
/** The versions from the earliest, the one he meets first in brackets, and whether it opens as the comparison. */
const told = (found: ReturnType<typeof arrangePointVersions>) => found && [
  found.list.map(({ kind, cells }, index) => {
    const name = kind === 'standing' || kind === 'saved' ? kind : Object.values(cells).join(' / ');
    return index === found.first ? `[${name}]` : name;
  }).join(' · '), found.compared ? 'compared' : 'text'];

describe('time decides', () => {
  it.each([
    ['written after the saved ones', { times: { p: at(200) } }, 'later', ['standing · [Other words]', 'compared']],
    ['written before the saved ones', { times: { p: at(50) } }, 'earlier', ['Other words · [standing]', 'text']],
    ['begun from the words that are saved', { openings: { p: 'Saved words' }, times: { p: at(50) } }, 'later', ['standing · [Other words]', 'compared']],
    ['asked for over the words that stand', { kind: 'ai' as const, latest: true }, 'later', ['standing · [Other words]', 'compared']],
    ['kept without a time', {}, 'unknown', ['standing · [Other words]', 'compared']],
  ])('words %s', (_name, over, order, expected) => {
    const found = arrangePointVersions([source(over)], text());
    expect(told(found)).toEqual(expected);
    expect(found?.list.find(({ kind }) => kind !== 'standing')?.order).toBe(order);
  });

  it('asks when the saved words have no time of their own', () => {
    const found = arrangePointVersions([source({ times: { p: at(200) } })], text({ savedTimes: { p: null } }));
    expect(found?.list[1].order).toBe('unknown');
  });

  it('stands every answer in its turn, the newest last, however many he asked for', () => {
    const found = arrangePointVersions([
      answer({ id: 'c', cells: { p: 'Third' }, madeAtMs: 300, fresh: true }), answer({ id: 'b', cells: { p: 'Second' }, madeAtMs: 200, fresh: true }),
      source({ id: 'typed', cells: { p: 'Typed long ago' }, times: { p: at(40) } }),
    ], text());
    expect(told(found)).toEqual(['Typed long ago · standing · Second · [Third]', 'text']);
  });

  it('puts words left from an earlier visit behind the words typed in this one, and the saved text between them', () => {
    const typing = text({ visible: { p: 'Typed now' }, unsaved: true });
    expect(told(arrangePointVersions([source({ times: { p: at(200) } })], typing))).toEqual(['saved · Other words · [standing]', 'text']);
    expect(told(arrangePointVersions([source({ times: { p: at(50) } })], typing))).toEqual(['Other words · saved · [standing]', 'text']);
  });

  it('puts an answer behind the words he has typed since it came', () => {
    const typing = text({ visible: { p: 'Typed now' }, unsaved: true });
    expect(told(arrangePointVersions([answer({ passed: true, fresh: true })], typing))).toEqual(['saved · New answer · [standing]', 'text']);
  });
});

/** «Я ожидал, чтобы окажется новый» for one he has just asked for, the difference when «не сохранил, и ты зашёл» (owner, 2026-12-21). */
describe('which version he meets first', () => {
  it('is the new one as a text when he has just asked for it, and as the comparison when he came back to it', () => {
    expect(told(arrangePointVersions([answer({ fresh: true })], text()))).toEqual(['standing · [New answer]', 'text']);
    expect(told(arrangePointVersions([answer()], text()))).toEqual(['standing · [New answer]', 'compared']);
  });

  it('is the comparison over words he has typed and not saved: they are nowhere else', () => {
    const found = arrangePointVersions([answer({ fresh: true })], text({ visible: { p: 'Typed now' }, unsaved: true }));
    expect(told(found)).toEqual(['saved · standing · [New answer]', 'compared']);
  });

  it('is the only one in a point with no words: there is nothing to turn to and nothing to compare', () => {
    expect(told(arrangePointVersions([answer()], text({ visible: { p: '' }, saved: { p: '' } })))).toEqual(['[New answer]', 'text']);
  });

  it('leaves the empty text he made of a full one as a version of its own', () => {
    const found = arrangePointVersions([answer({ passed: true })], text({ visible: { p: '' }, unsaved: true }));
    expect(told(found)).toEqual(['saved · New answer · [standing]', 'text']);
  });
});

describe('the same words are one version', () => {
  /** His case: the answer of the AI lay on the device as an unsaved draft and on the server as an answer nobody took. */
  it('merges the answer of the AI with the draft it became, and one press answers for both', () => {
    const given = answer({ cells: { p: '**Example:** he waits' }, fresh: true });
    const draft = source({ id: 'draft', cells: { p: '**Example:**\n\n- he waits' }, times: { p: at(200) } });
    const found = arrangePointVersions([draft, given], text());
    expect(found?.list).toHaveLength(2);
    expect(found?.list[1]).toMatchObject({ kind: 'ai', order: 'later', fresh: true, from: ['draft', 'ai'] });
  });

  it('makes no version of what the point shows already, however it is typed', () => {
    expect(arrangePointVersions([source({ cells: { p: '- Saved words' } })], text({ visible: { p: '* Saved words' } }))).toBeUndefined();
  });

  it('keeps the saved text a press away while the words of an answer lie over it unsaved', () => {
    const laid = text({ visible: { p: 'New answer' }, unsaved: true, laid: true });
    expect(told(arrangePointVersions([], laid))).toEqual(['saved · [standing]', 'text']);
    // Words he has typed himself are not a choice between versions: the point is as it always was.
    expect(arrangePointVersions([], { ...laid, laid: false })).toBeUndefined();
    // Saved, they are the text of the plan: the choice is over.
    expect(arrangePointVersions([], { ...laid, saved: { p: 'New answer' }, unsaved: false })).toBeUndefined();
  });
});

describe('a point of several cells', () => {
  const cells = { p: 'Same', s1: 'New first', s2: 'New second' };
  const three = { p: 'Same', s1: 'First', s2: 'Second' };
  const point = text({ visible: three, saved: three, savedTimes: { s1: at(100), s2: at(300) } });

  it('carries only the cells that would change', () => {
    expect(arrangePointVersions([answer({ cells })], point)?.list[1].cells).toEqual({ s1: 'New first', s2: 'New second' });
  });
  it('keeps an answer of the AI whole, and splits typed cells by their own time', () => {
    const times = { s1: at(200), s2: at(200) };
    expect(told(arrangePointVersions([answer({ cells, times, latest: false })], point))).toEqual(['standing · [New first / New second]', 'compared']);
    expect(told(arrangePointVersions([source({ cells, times })], point))).toEqual(['New second · standing · [New first]', 'compared']);
  });
  it('goes back to the saved words only in the cells that differ', () => {
    const found = arrangePointVersions([answer({ cells, passed: true })], { ...point, visible: { ...three, s2: 'Typed now' }, unsaved: true });
    expect(found?.list[0]).toMatchObject({ kind: 'saved', cells: { s2: 'Second' } });
  });
});

it('reads the time of the saved words only where the order depends on it', () => {
  const saved = { p: 'Saved words', s1: 'First', s2: 'Second' };
  const times = { p: at(1), s1: at(1), s2: at(1) };
  expect(cellsAskingForTime(source({ cells: { p: 'Saved words', s1: 'Other', s2: 'Other' }, times, openings: { s2: 'Second' } }), saved)).toEqual(['s1']);
  expect(cellsAskingForTime(source({ cells: { s1: 'Other' } }), saved)).toEqual([]);
  expect(cellsAskingForTime(source({ cells: { s1: 'Other' }, times, latest: true }), saved)).toEqual([]);
});
