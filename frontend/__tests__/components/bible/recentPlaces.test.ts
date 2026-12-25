import { latestLines, recentInBible } from '@/components/bible/recent/recentPlaces';

import type { StudyNote } from '@/models/models';

/** Noon, so the person's day is the same in every zone the tests run in. */
const at = (day: number) => `2026-12-${day}T12:00:00.000Z`;
const marks = (book: string, verses: Record<string, { m?: string; p?: string }>, markedAt?: Record<string, string>, more = {}) =>
  ({ bible: 'rst', book, verses, updatedAt: at(24), ...(markedAt && { markedAt }), ...more });
const note = (id: string, type: StudyNote['type'], place: object, day: number, more: Partial<StudyNote> = {}): StudyNote => ({
  id, userId: 'u', type, content: id, tags: [], isDraft: false, createdAt: at(1), updatedAt: at(day),
  scriptureRefs: [{ id: `${id}-ref`, bible: 'rst', book: 'Romans', chapter: 8, ...place }], ...more,
});
const shape = (list: ReturnType<typeof recentInBible>) => list.map(({ book, chapter, day, lines }) => [book, chapter, day, lines.map(({ kind, verse }) => `${kind} ${verse}`)]);

describe('recent places in the Bible', () => {
  it('gathers marks, paragraphs, comments and analyses of one day and chapter, the latest chapter first', () => {
    const list = recentInBible(
      [marks('Romans', { v8_28: { m: '0-2-red' }, v8_1: { p: '1-4-blue' } }, { v8_28: at(23), v8_1: at(23) }), marks('Psalms', { v22_4: { p: '6-13-gray' } }, { v22_4: at(24) })],
      [note('Life', 'comment', { fromVerse: 1, toVerse: 11 }, 23), note('Aside', 'comment', { fromVerse: 2 }, 23), note('Parts', 'analysis', { fromVerse: 5, toVerse: 8 }, 23)], 'ru');
    expect(shape(list)).toEqual([
      ['Psalms', 22, '2026-12-24', ['marks 4']],
      ['Romans', 8, '2026-12-23', ['paragraph 1', 'marks 1', 'comment 2', 'analysis 5', 'marks 28']],
    ]);
  });

  it('puts marks with no recorded day last, under no day, whatever the book\'s last change says', () => {
    const list = recentInBible([marks('Isaiah', { v40_31: { p: '0-3-yellow' } }, undefined, { updatedAt: at(25) }), marks('John', { v15_5: { m: '0-1-orange' }, v15_4: { p: '0-0-gray' } }, { v15_5: at(20) })], [], 'ru');
    expect(shape(list)).toEqual([
      ['John', 15, '2026-12-20', ['marks 5']],
      ['Isaiah', 40, null, ['marks 31']],
      ['John', 15, null, ['marks 4']],
    ]);
  });

  it('keeps a chapter marked in two translations apart: the marks lie on different words', () => {
    const list = recentInBible([marks('John', { v3_16: { p: '0-1-blue' } }, { v3_16: at(23) }), marks('John', { v3_16: { p: '0-1-blue' } }, { v3_16: at(24) }, { bible: 'kjv' })], [], 'ru');
    expect(list.map(({ bible }) => bible)).toEqual(['kjv', 'rst']);
  });

  it('leaves out notes, questions, erased marks\' moments, whole books and broken records', () => {
    expect(recentInBible([marks('Romans', {}, { v8_1: at(24) }), marks('Nowhere', { v1_1: { p: '0-1-blue' } }), { bible: 'none', book: 'Romans', verses: { v1_1: { p: '0-1-blue' } } }],
      [note('n', 'note', {}, 24), note('q', 'question', {}, 24), note('book', 'comment', { chapter: undefined }, 24), note('bare', 'comment', {}, 24, { scriptureRefs: [] })], 'ru')).toEqual([]);
  });

  it('reads a book kept under an old label', () => {
    expect(shape(recentInBible([marks('2 CORINTHIANS', { v4_6: { p: '0-1-blue' } }, { v4_6: at(24) })], [], 'ru'))).toEqual([['2 Corinthians', 4, '2026-12-24', ['marks 6']]]);
  });

  it('honours the kind the person chose for a comment', () => {
    const list = recentInBible([], [note('one', 'comment', { fromVerse: 3 }, 24, { paragraph: true }), note('many', 'comment', { fromVerse: 4, toVerse: 6 }, 24, { paragraph: false })], 'ru');
    expect(list[0].lines.map(({ kind }) => kind)).toEqual(['paragraph', 'comment']);
  });

  it('shows the latest lines of a chapter in the order of the text', () => {
    const [entry] = recentInBible([marks('Romans', { v8_1: { p: '0-0-blue' }, v8_2: { p: '0-0-blue' }, v8_3: { p: '0-0-blue' } },
      { v8_1: '2026-12-24T12:03:00.000Z', v8_2: '2026-12-24T12:01:00.000Z', v8_3: '2026-12-24T12:02:00.000Z' })], [], 'ru');
    expect(latestLines(entry.lines, 2).map(({ verse }) => verse)).toEqual([1, 3]);
  });
});
