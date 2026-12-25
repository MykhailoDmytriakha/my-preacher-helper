import { mergeFields } from '@/data-engine/protocol';
import { markedAtAfter, mergeMarkedAt, readMarkedAt } from '@/utils/bibleMarkDays';

const MONDAY = '2026-12-21T08:00:00.000Z', TUESDAY = '2026-12-22T08:00:00.000Z', WEDNESDAY = '2026-12-23T08:00:00.000Z';
const field = (value: string | undefined) => (value === undefined ? { exists: false } : { exists: true, value });

describe('when a verse was marked', () => {
  it('stamps a verse that gained colour and leaves its neighbours their own moments', () => {
    expect(markedAtAfter({ v8_1: MONDAY, v8_2: MONDAY }, { v8_1: { p: '0-1-blue' }, v8_2: { m: '0-1-red' } },
      { v8_1: { p: '0-1-blue' }, v8_2: { m: '0-3-red' }, v8_5: { p: '2-4-gray' } }, TUESDAY))
      .toEqual({ v8_1: MONDAY, v8_2: TUESDAY, v8_5: TUESDAY });
  });

  it('takes a recoloured word for a new mark, and an eraser for none', () => {
    const before = { v8_1: { p: '0-5-blue' }, v8_2: { p: '0-5-blue' }, v8_3: { p: '0-5-blue' } };
    expect(markedAtAfter({ v8_1: MONDAY, v8_2: MONDAY, v8_3: MONDAY }, before, { v8_1: { p: '0-5-red' }, v8_2: { p: '0-2-blue' } }, TUESDAY))
      .toEqual({ v8_1: TUESDAY, v8_2: MONDAY });
  });

  it('invents no moment for marks made before moments were kept', () => {
    const marks = { v8_1: { p: '0-1-blue' } };
    expect(markedAtAfter(undefined, marks, { ...marks, v8_2: { p: '0-1-blue' } }, TUESDAY)).toEqual({ v8_2: TUESDAY });
  });

  it('reads only moments under verses', () => {
    expect(readMarkedAt({ v8_1: MONDAY, v8_2: 'soon', '8:3': MONDAY, v8_4: 5 })).toEqual({ v8_1: MONDAY });
    expect(readMarkedAt([MONDAY])).toEqual({});
  });

  it('joins two copies by the later moment of each verse', () => {
    expect(mergeMarkedAt({ v8_1: WEDNESDAY, v8_2: MONDAY }, { v8_1: TUESDAY, v8_3: TUESDAY })).toEqual({ v8_1: WEDNESDAY, v8_2: MONDAY, v8_3: TUESDAY });
  });

  it.each([
    ['both marked the verse, here later', MONDAY, WEDNESDAY, TUESDAY, WEDNESDAY],
    ['both marked the verse, there later', MONDAY, TUESDAY, WEDNESDAY, WEDNESDAY],
    ['erased here, marked again there', MONDAY, undefined, TUESDAY, TUESDAY],
    ['first marked on both', undefined, TUESDAY, MONDAY, TUESDAY],
  ])('never asks the person about a moment: %s', (_name, base, mine, theirs, kept) => {
    expect(mergeFields(field(base), field(mine), field(theirs), ['markedAt', 'v8_1'])).toEqual({ value: field(kept), conflicts: [] });
  });

  it('merges the whole map verse by verse, also where no copy had one', () => {
    const map = (value: Record<string, string>) => ({ exists: true, value });
    expect(mergeFields({ exists: false }, map({ v8_1: MONDAY, v8_2: TUESDAY }), map({ v8_1: TUESDAY }), ['markedAt']))
      .toEqual({ value: map({ v8_1: TUESDAY, v8_2: TUESDAY }), conflicts: [] });
  });
});
