import { matchesSearch, notePlacesBySection, searchWords } from '@/utils/notePlaces';

import type { ScriptureReference } from '@/models/models';

/** The shape of the owner's note «Путь Павла в Рим»: sections `##`, subsections `###`, places in brackets. */
const NOTE = [
  '## Когда воля Божья ясна, а путь идёт не так',
  '',
  'Бог сказал Ионе прямо (Ион 1:2). И всё же он бежал (Ион 1:4; 2:1; 3:1-3).',
  '',
  '## Воля открывается на один шаг',
  '',
  '### Дамаск',
  '',
  'Павел услышал: «встань и иди в город» (Деян 9:6). Потом его отвели (Деян 21:4, 12).',
  '',
  '## Случайность, которая повернула путь к Риму',
  '',
  'Всё содействует ко благу (Рим 8:28).',
].join('\n');

const ref = (id: string, book: string, chapter: number, fromVerse: number, toVerse?: number): ScriptureReference =>
  ({ id, bible: 'rst', book, chapter, fromVerse, ...(toVerse ? { toVerse } : {}) });

describe('notePlacesBySection', () => {
  it('puts each place under the section that first names it, in the order the text names them', () => {
    const refs = [
      ref('r', 'Romans', 8, 28),
      ref('j1', 'Jonah', 1, 2, 4),
      ref('j2', 'Jonah', 2, 1),
      ref('a6', 'Acts', 9, 6),
      ref('a12', 'Acts', 21, 12),
      ref('j3', 'Jonah', 3, 1, 3),
    ];
    const groups = notePlacesBySection(NOTE, refs, 'ru');
    expect(groups.map((group) => [group.heading, group.places.map((place) => place.ref.id)])).toEqual([
      ['Когда воля Божья ясна, а путь идёт не так', ['j1', 'j2', 'j3']],
      // A `###` subsection belongs to its `##` section: the shallowest headings are the sections.
      ['Воля открывается на один шаг', ['a6', 'a12']],
      ['Случайность, которая повернула путь к Риму', ['r']],
    ]);
  });

  it('keeps a place the text never writes, last and apart', () => {
    const groups = notePlacesBySection(NOTE, [ref('r', 'Romans', 8, 28), ref('p', 'Philippians', 1, 12, 18)], 'ru');
    expect(groups.at(-1)).toEqual({ heading: null, places: [{ ref: expect.objectContaining({ id: 'p' }), heading: null }], unwritten: true });
  });

  it('gives a note without headings one group, and a note without places nothing', () => {
    expect(notePlacesBySection('Иона бежал (Ион 1:3).', [ref('j', 'Jonah', 1, 3)], 'ru'))
      .toEqual([{ heading: null, places: [expect.objectContaining({ heading: null })] }]);
    expect(notePlacesBySection(NOTE, [], 'ru')).toEqual([]);
  });
});

describe('note place search', () => {
  const romans = searchWords('Рим 8:28 К Римлянам Притом знаем, что любящим Бога все содействует ко благу.');
  const peter = searchWords('1Пет 1:15–16 1 Петра но, по примеру призвавшего вас Святого');

  it('finds a word from its start: «рим» finds Рим and Римлянам, never «примеру»', () => {
    expect(matchesSearch(romans, 'рим')).toBe(true);
    expect(matchesSearch(peter, 'рим')).toBe(false);
  });

  it('finds a place by its numbers and its book, ignoring ё and the kind of dash', () => {
    expect(matchesSearch(romans, '8:28')).toBe(true);
    expect(matchesSearch(romans, 'рим 8')).toBe(true);
    expect(matchesSearch(peter, '1 пет 1:15-16')).toBe(true);
    expect(matchesSearch(searchWords('Ещё'), 'еще')).toBe(true);
    expect(matchesSearch(romans, '')).toBe(true);
  });
});

describe('a place goes where the text writes that very place', () => {
  it('puts «Ин 3:16–18» under the section that writes it, though «Ин 3:16» came a section earlier', () => {
    const note = '## Первый\n\nТак возлюбил (Ин 3:16).\n\n## Второй\n\nИ дальше (Ин 3:16-18).';
    const groups = notePlacesBySection(note, [ref('one', 'John', 3, 16), ref('run', 'John', 3, 16, 18)], 'ru');
    expect(groups.map((group) => [group.heading, group.places.map((place) => place.ref.id)])).toEqual([
      ['Первый', ['one']], ['Второй', ['run']],
    ]);
  });

  it('finds a stored chapter range where the text writes its chapters', () => {
    const note = '## Имена\n\nДевять глав имён (1 Пар 1-9).';
    const range = { id: 'range', bible: 'rst' as const, book: '1 Chronicles', chapter: 1, toChapter: 9, fromVerse: 1 };
    expect(notePlacesBySection(note, [range], 'ru')).toEqual([{ heading: 'Имена', places: [expect.objectContaining({ heading: 'Имена' })] }]);
  });

  it('cuts the query as it cuts the words: «Ион.1:2-4» finds Ион 1:2–4', () => {
    expect(matchesSearch(searchWords('Ион.1:2-4 Иона встань, иди в Ниневию'), 'Ион.1:2–4')).toBe(true);
  });
});

describe('a heading is never read together with the paragraph under it', () => {
  it.each([['a single line break', '\n'], ['Windows line breaks', '\r\n\r\n']])('with %s after «## Section 1» the place stays John 3:16', (_case, gap) => {
    const note = `## Section 1${gap}John 3:16 says it.`;
    const groups = notePlacesBySection(note, [{ id: 'j', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 }], 'en');
    expect(groups).toEqual([{ heading: 'Section 1', places: [expect.objectContaining({ heading: 'Section 1' })] }]);
  });
});
