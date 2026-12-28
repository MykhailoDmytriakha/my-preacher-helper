import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(["ru"]);

import fs from 'fs';
import path from 'path';

import { bookSequence, SYNODAL_BOOKS } from '@/components/bible/bookOrder';
import { buildSearchModel, rowForEnter, type ModelInput, type ModelRow } from '@/components/bible/search/searchModel';
import { readLine } from '@/utils/bibleSearch/query';
import { answerSearch } from '@/utils/bibleSearch/results';
import { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';
import { bookSlug, type BookText } from '@/utils/bibleText';
import { thoughtOf } from '@/utils/bibleThought';

import type { SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import type { TFunction } from 'i18next';

/*
 * What the line says when not every book was searched (Codex review, 2026-10-23): the counts are
 * qualified, the steps stay, and «nowhere in the Bible» is never said.
 */
const t = ((key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key)) as unknown as TFunction;
const order = bookSequence(SYNODAL_BOOKS);
const johnOnly = new BibleSearchIndex(order);
johnOnly.addBook(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/bible-text/rst/v1', `${bookSlug('John')}.json`), 'utf8')) as BookText);

function model(line: string, index: Partial<SearchIndexState>, offline: boolean, more: Partial<ModelInput> = {}, textOf: (book: string, chapter: number, verse: number) => string | null = () => null) {
  const state = { index: johnOnly, indexed: 1, total: 66, loading: false, missing: 65, version: 1, wordFormsReady: true, wordFormsError: null, ...index } as SearchIndexState;
  const reading = readLine(line, { bible: 'rst', books: SYNODAL_BOOKS });
  const answer = reading.kind === 'search' ? answerSearch(johnOnly, reading.query, SYNODAL_BOOKS) : null;
  const input: ModelInput = {
    reading, books: SYNODAL_BOOKS, answer, index: state, bible: 'rst', locale: 'ru', t, wide: true, asWords: false, bookReadAs: null,
    allBooks: false, fixChapters: false, opened: new Set(), offline, layoutFixed: null, limit: 40, booksBegun: null, ...more,
  };
  return buildSearchModel(input, textOf);
}

// BUG-20261027-search-related-words: «Слова на «корин»: душу коринф» — the label of a beginning stood over every form found.
describe('the forms found under the line', () => {
  it('names the beginnings only when every form shown begins one of them', () => {
    expect(model('хлеб жизн', {}, false).head?.formsLabel).toBe('bible.search.formsFound');
    expect(model('жизн', {}, false).head?.formsLabel).toContain('bible.search.begun');
  });
});

// BUG-20261027-search-related-words: a line whose first letters may be books keeps its other reading a tap away.
describe('the other reading of first letters that may be books', () => {
  const begun = { line: '1Кор 2Кор душ', bookIds: ['1 Corinthians', '2 Corinthians'], said: 'корин', place: false, asWords: 'корин* душ', found: 4 };
  it('shown as the books, offers the words — the letters with a star, so a book named before them stays', () => {
    const shown = model('Ин хлеб', {}, false, { booksBegun: { ...begun, chosen: true } });
    expect(shown.head?.asWordsLink).toEqual({ label: 'bible.search.asWordLink{"word":"корин","words":"корин"}', run: { kind: 'write', line: 'корин* душ' } });
  });
  it('shown as words, offers the books where they find verses — and only there', () => {
    const shown = model('хлеб', {}, false, { booksBegun: { ...begun, chosen: false } });
    expect(shown.head?.asWordsLink?.run).toEqual({ kind: 'write', line: '1Кор 2Кор душ' });
    expect(shown.head?.asWordsLink?.label).toContain('bible.search.searchInBooks');
    expect(model('хлеб', {}, false, { booksBegun: { ...begun, found: 0, chosen: false } }).head?.asWordsLink).toBeNull();
  });
});

// BUG-20261228-show-all-jumps: two lines took turns as every book came, one over the list and one under it, and the list went up and down.
describe('a thought searched while the books still come', () => {
  const known = thoughtOf([{ kind: 'answer', thought: 'Христос — хлеб.', ideas: [{ name: 'Хлеб', words: ['хлеб'] }], sets: [['хлеб']], shades: [{ says: 'Хлеб жизни', places: ['John 6:35', 'John 6:48'] }] }]);
  const rowsWhile = (loading: boolean, wordsRead: boolean) => model('хлеб жизни', { loading, missing: 0, ...(!loading && { total: 1 }) }, false, { thought: { known, asking: false, refused: false }, wordsRead }).rows;
  it('one line says so, in one place, whether the words of this book are read already or not', () => {
    const reading = rowsWhile(true, false);
    const busy = reading.findIndex((row) => row.type === 'more');
    expect(reading[busy]).toMatchObject({ busy: true, text: 'bible.search.meaning.walking' });
    expect(reading[busy - 1].type).toBe('map');
    expect(reading.filter((row) => row.type === 'more')).toHaveLength(1);
    expect(rowsWhile(true, true).map(({ key }) => key)).toEqual(reading.map(({ key }) => key));
    expect(rowsWhile(false, false).map(({ key }) => key)).toEqual(reading.map(({ key }) => key));
  });
});

// The same bug, its worst part: with every book the words are read anew, and meanwhile the verses they had found were gone with their button.
describe('the verses found by near words while the words are read over one book more', () => {
  const known = (words: string) => thoughtOf([
    { kind: 'answer', thought: 'Христос питает.', ideas: [{ name: 'Хлеб', words: words.split(' ') }], sets: words.split(' ').map((word) => [word]), shades: [] },
    { kind: 'judged', yes: ['John 2:9', 'John 2:10', 'John 6:55', 'John 4:46'], no: [] },
  ]);
  const near = (word: string, wordsRead: boolean) => model('свадьба радость', { loading: true, missing: 0 }, false, { thought: { known: known(word), asking: false, refused: false }, wordsRead })
    .rows.filter((row) => row.type === 'verse').map(({ key }) => key);
  // Codex review, 2026-12-28: the ideas a verse was found by are told by their numbers, and another phrase has others.
  it('are not taken for another phrase that has their words, nor kept for a word put out meanwhile', () => {
    type Part = Parameters<typeof thoughtOf>[0][number];
    const judged: Part = { kind: 'judged', yes: ['John 2:9'], no: [] };
    const answer = (ideas: { name: string; words: string[] }[], sets: string[][]): Part => ({ kind: 'answer', thought: 'Питает.', ideas, sets, shades: [] });
    const shown = (parts: Part[], wordsRead: boolean) => model('свадьба радость', { loading: true, missing: 0 }, false, { thought: { known: thoughtOf(parts), asking: false, refused: false }, wordsRead })
      .rows.filter((row) => row.type === 'verse').map(({ key }) => key);
    const first = [answer([{ name: 'Хлеб', words: ['хлеб'] }, { name: 'Вино', words: ['вино'] }], [['вино']]), judged];
    expect(shown(first, true)).toContain('John 2:9');
    expect(shown([answer([{ name: 'Пища', words: ['хлеб', 'вино', 'пастырь'] }], [['вино'], ['пастырь']]), judged], false)).not.toContain('John 2:9');
    expect(shown(first, true)).toContain('John 2:9');
    expect(shown([...first, { kind: 'word', idea: 'Вино', word: 'вино', is: 'out' }], false)).not.toContain('John 2:9');
  });
  it('stay as they were found, and are not shown for other words', () => {
    const found = near('вино', true);
    expect(found).toContain('John 2:9');
    expect(near('вино', false)).toEqual(found);
    // A word he adds to them is looked up the same way.
    expect(near('вино пастырь', false)).toEqual(found);
    expect(near('пастырь', false)).not.toContain('John 2:9');
  });
});

// The owner, 2026-12-28, «что такое Сион» on the site: «когда нажимаешь кнопку раскрытий, то страница не двигается». The button stood
// under the last part, and the verses it opened came into the parts far above it, out of sight.
describe('an answer of several parts', () => {
  const known = thoughtOf([{ kind: 'answer', thought: 'Что такое вода.', about: 'вода', ideas: [{ name: 'Вода', words: ['вода'] }], sets: [], shades: [
    { says: 'Рождение', places: ['John 3:5', 'John 3:23', 'John 1:26', 'John 1:33'] },
    { says: 'Живая вода', places: ['John 4:10', 'John 4:11', 'John 4:13', 'John 4:14', 'John 4:15', 'John 7:38'] },
    { says: 'Знамение', places: ['John 2:7'] },
  ] }]);
  const rows = (unfolded: Record<string, number> = {}, holds: string | null = null) => {
    const all = model('что такое вода', { missing: 0 }, false, { thought: { known, asking: false, refused: false }, wordsRead: true, unfolded, holds }, (...place) => johnOnly.verseText(...place)).rows;
    return all.slice(all.findIndex(({ key }) => key === 'circle-answers') + 1, all.findIndex(({ key }) => key === 'John 2:7') + 1);
  };
  const named = (shown: readonly ModelRow[]) => shown.map((row) => (row.type === 'verse' ? row.key : 'title' in row ? row.title : row.type));
  const button = (shown: readonly ModelRow[]) => shown.find((row) => row.type === 'showMore') as Extract<ModelRow, { type: 'showMore' }>;

  it('opens each part at its own button, right under its verses; a part of four needs none', () => {
    const folded = rows();
    expect(named(folded)).toEqual(['Рождение', 'John 3:5', 'John 3:23', 'John 1:26', 'John 1:33', 'Живая вода', 'John 4:10', 'John 4:11', 'bible.search.meaning.showCircle{"count":6}', 'Знамение', 'John 2:7']);
    const { run } = button(folded);
    if (run.kind !== 'unfold') throw new Error('it opens the part');
    expect(run.next).toBe('John 4:13');
    const open = rows({ [run.of]: run.limit });
    expect(named(open)).toEqual(['Рождение', 'John 3:5', 'John 3:23', 'John 1:26', 'John 1:33', 'Живая вода', 'John 4:10', 'John 4:11', 'John 4:13', 'John 4:14', 'John 4:15', 'John 7:38', 'bible.search.collapse', 'Знамение', 'John 2:7']);
    expect(button(open).run).toMatchObject({ kind: 'fold', of: run.of, hides: ['John 4:13', 'John 4:14', 'John 4:15', 'John 7:38'] });
  });
  it('a part he opened is told by its name: another one that comes or goes changes nothing in it', () => {
    const places = ['John 4:10', 'John 4:11', 'John 4:13', 'John 4:14', 'John 4:15', 'John 7:37', 'John 7:38', 'John 3:5'];
    const answer = (shades: { says: string; places: string[] }[], unfolded: Record<string, number> = {}) => model('что такое вода', { missing: 0 }, false, {
      thought: { known: thoughtOf([{ kind: 'answer', thought: 'Что такое вода.', about: 'вода', ideas: [{ name: 'Вода', words: ['вода'] }], sets: [], shades }]), asking: false, refused: false }, wordsRead: true, unfolded,
    }, (...place) => johnOnly.verseText(...place)).rows;
    const one = answer([{ says: 'Живая вода', places }]);
    // An answer of one part is a list like any other: five verses, and no name over them.
    expect(one.filter(({ key }) => places.includes(key))).toHaveLength(5);
    const pressed = button(one);
    if (pressed.run.kind !== 'unfold') throw new Error('it opens the part');
    const two = answer([{ says: 'Знамение', places: ['John 2:7'] }, { says: 'Живая вода', places }], { [pressed.run.of]: 100 });
    expect(two.filter(({ key }) => places.includes(key))).toHaveLength(8);
    expect(button(two)).toMatchObject({ key: pressed.key, folds: true });
  });
  it('has the part of the verse he came back to open, and no other', () => {
    expect(named(rows({}, 'John 4:15'))).toContain('John 7:38');
    expect(button(rows({}, 'John 3:23')).run.kind).toBe('unfold');
  });
});

describe('a search over some of the books', () => {
  it('offline: says where it looked, keeps the step wider and never says «nowhere»', () => {
    const shown = model('Рим хлеб', {}, true);
    const fix = shown.rows.find((row) => row.type === 'fix');
    expect(fix).toMatchObject({ text: expect.stringContaining('bible.search.everywhereSaved') });
    expect(fix?.type === 'fix' && fix.actions.map((action) => action.label)).toEqual(['bible.search.searchBible']);
    expect(shown.offline).toContain('bible.search.offline');
    expect(JSON.stringify(shown)).not.toContain('bible.search.nowhere');
  });

  it('online with books that did not load: the same, in the words of a failed load', () => {
    const shown = model('Рим хлеб', {}, false);
    expect(shown.rows.find((row) => row.type === 'fix')).toMatchObject({ text: expect.stringContaining('bible.search.everywhereLoaded') });
    expect(shown.offline).toContain('bible.search.partial');
  });

  it('keeps «search as words» for a book whose name is a word', () => {
    const shown = model('плач скрежет', {}, true);
    const fix = shown.rows.find((row) => row.type === 'fix');
    expect(fix?.type === 'fix' && fix.actions[0].run).toEqual({ kind: 'asWords', on: true });
  });

  // Codex review, 2026-10-27: several books whose first is an everyday word kept no way to search the line as words.
  it('keeps «search as words» for several books whose first is a word: «лев Иуды»', () => {
    const shown = model('лев Иуды', {}, false);
    expect(shown.rows[0]).toMatchObject({ type: 'book', key: 'as-words', run: { kind: 'asWords', on: true } });
    // Several names read as words — said in the plural («как слова»), not as one word.
    expect(shown.rows[0]).toMatchObject({ title: expect.stringContaining('bible.search.asWordsLink') });
  });

  // Codex review, 2026-10-27: a chapter after several books was dropped and the books searched whole, silently.
  it('a chapter after several books is said, with the books whole or the last book at that chapter', () => {
    const shown = model('Прит Еккл 3:1 свет', {}, false);
    const fix = shown.rows.find((row) => row.type === 'fix');
    expect(fix?.type === 'fix' && fix.title).toBe('bible.search.booksChapterTitle');
    expect(fix?.type === 'fix' && fix.actions.map((action) => action.run)).toEqual([
      { kind: 'write', line: 'Притч Еккл свет' },
      { kind: 'write', line: 'Притч 3:1 свет' },
      { kind: 'write', line: 'Еккл 3:1 свет' },
    ]);
  });

  // BUG-20261027-search-related-words: «корин 13:4» — a place in 1 or 2 Corinthians; each book is a way to it.
  it('a place after several books offers it in each book', () => {
    const fix = model('1Кор 2Кор 13:4', {}, false).rows.find((row) => row.type === 'fix');
    expect(fix?.type === 'fix' && fix.title).toBe('bible.search.booksPlaceTitle');
    expect(fix?.type === 'fix' && fix.actions.map((action) => [action.label, action.run])).toEqual([
      ['1Кор 13:4', { kind: 'write', line: '1Кор 13:4' }],
      ['2Кор 13:4', { kind: 'write', line: '2Кор 13:4' }],
    ]);
  });

  // Codex review r2, 2026-10-27: each line a button writes reads back as what the button says.
  it.each([
    ['Прит Еккл 3:1-8 время', ['Притч Еккл время', 'Притч 3:1-8 время', 'Еккл 3:1-8 время']],
    // «Лев» second in a list is the word — the person's own «левит» is written instead.
    ['Прит Левит 3 свет', ['прит левит свет', 'Притч 3 свет', 'Лев 3 свет']],
    // «Иоанн» after «Ин» is the word, not John again.
    ['Мф Ин 3 Иоанн', ['Мф Ин иоанн', 'Мф 3 иоанн', 'Ин 3 иоанн']],
    // «Иов» would join the list once the chapter is gone: no line searches the two books for it, so no button says so.
    ['Прит Еккл 3 Иов', ['Притч 3 иов', 'Еккл 3 иов']],
    // A chapter only some of the books have: Ecclesiastes has twelve.
    ['Прит Еккл 20 свет', ['Притч Еккл свет', 'Притч 20 свет']],
  ])('the books-chapter buttons for «%s» write lines that read back as said', (line, written) => {
    const fix = model(line, {}, false).rows.find((row) => row.type === 'fix');
    const actions = fix?.type === 'fix' ? fix.actions : [];
    expect(actions.map((action) => action.run)).toEqual(written.map((text) => ({ kind: 'write', line: text })));
    expect(actions[0].primary).toBe(true);
  });

  it('while books arrive: says it is still loading, and the wider counts wait', () => {
    const empty = model('Рим хлеб', { loading: true, missing: 0 }, false);
    expect(empty.rows).toEqual([expect.objectContaining({ type: 'more', text: expect.stringContaining('bible.search.stillLoadingTitle') })]);
    const found = model('Иоанна хлеб', { loading: true, missing: 0 }, false);
    expect(found.head).toMatchObject({ wider: [], where: expect.stringContaining('bible.search.stillLoading') });
  });
});

describe('a word being typed', () => {
  it('says the words were found by their beginning, and marks them in the verse', () => {
    const shown = model('Ин хле', { indexed: 66, missing: 0 }, false);
    expect(shown.head?.formsLabel).toBe('bible.search.begun{"words":"bible.search.quote{\\"text\\":\\"хле\\"}"}');
    expect(shown.head?.forms).toEqual(expect.arrayContaining(['хлеб', 'хлеба']));
    const verse = shown.rows.find((row) => row.type === 'verse');
    expect(verse?.type === 'verse' && verse.pieces.filter((piece) => piece.lit).map((piece) => piece.text.toLowerCase())).toEqual(
      expect.arrayContaining([expect.stringMatching(/^хлеб/)]),
    );
  });
});

describe('what Enter opens', () => {
  const verse = (key: string): ModelRow => ({ type: 'verse', key, ref: key, pieces: [], seen: false, run: { kind: 'write', line: key } });
  const rows: ModelRow[] = [{ type: 'head', key: 'h', title: 'h' }, verse('a'), verse('b'), { type: 'showMore', key: 'show-more', title: '', meta: '', run: { kind: 'more', limit: 80, next: 'c' } }];

  it('opens the row the arrows are on, even before the rows on screen caught up (Codex review r8)', () => {
    expect(rowForEnter(rows, 'b')?.key).toBe('b');
    expect(rowForEnter(rows, 'show-more')?.key).toBe('show-more');
  });

  it('else the first place, book or verse — never «Показать ещё» by default', () => {
    expect(rowForEnter(rows, null)?.key).toBe('a');
    expect(rowForEnter(rows, 'gone')?.key).toBe('a');
    expect(rowForEnter([rows[3]], null)).toBeNull();
  });
});


// An open quoted phrase keeps its presentation explicit when ordinary words share the query.
describe('ordinary words together with an unfinished quoted phrase', () => {
  it('names both the words and the unfinished phrase after finding the actual verse', () => {
    const result = model('Ин есмь "хлеб жи', {}, false);
    expect(result.rows.some(row => row.type === 'verse' && row.run.kind === 'open' && row.run.target.bookId === 'John' && row.run.target.chapter === 6 && row.run.target.verse === 35)).toBe(true);
    expect(result.head?.formsLabel).toBe('bible.search.wordsAndPhraseBeginning');
  });
});

// BUG-20261121-search-passage-shows-first-verse: «пс 103 1-2» showed only 103:1 under «Псалтирь 103:1–2».
describe('the text a place shows before it is opened or inserted', () => {
  const words = (bookId: string, chapter: number, verse: number) => `${bookId} ${chapter}:${verse} words`;
  const placeOf = (line: string) => {
    const reading = readLine(line, { bible: 'rst', books: SYNODAL_BOOKS });
    const input: ModelInput = {
      reading, books: SYNODAL_BOOKS, answer: null, index: { index: johnOnly, indexed: 1, total: 66, loading: false, missing: 65, version: 1, wordFormsReady: true, wordFormsError: null } as SearchIndexState,
      bible: 'rst', locale: 'ru', t, wide: true, asWords: false, bookReadAs: null, allBooks: false, fixChapters: false, opened: new Set(),
      offline: false, layoutFixed: null, limit: 40, booksBegun: null,
    };
    return buildSearchModel(input, words).rows.find((row) => row.type === 'place') as Extract<ModelRow, { type: 'place' }>;
  };

  it('shows every verse of a passage, in order', () => {
    expect(placeOf('пс 103 1-2').text).toBe('Psalms 103:1 words Psalms 103:2 words');
  });

  it('shows the one verse of a verse, and a chapter by its first verse', () => {
    expect(placeOf('ин 3 16').text).toBe('John 3:16 words');
    expect(placeOf('ин 3').text).toBe('John 3:1 words');
  });
});

// BUG-20261226-all-in-bible-leaves-out-similar: twenty verses by the dictionary were listed, the rest counted and opened, never in sight.
it('the verses by the dictionary are listed, counted and handed over beside the text in the same number', () => {
  const hits = Array.from({ length: 25 }, (_, at) => ({ key: `John 1:${at + 1}`, hit: { book: 'John', chapter: 1, verse: at + 1, text: `words ${at + 1}` } }));
  const shown = model('хлеб жизни', {}, false, { byDictionary: { hits, matchers: [] } as unknown as ModelInput['byDictionary'] });
  const listed = shown.rows.filter((row) => row.type === 'verse').length;
  expect(shown.rows).toContainEqual({ type: 'head', key: 'dictionary-head', title: 'bible.search.meaning.byDictionary{"count":20}' });
  expect(shown.found?.verses).toHaveLength(listed);
  expect(shown.head?.count).toBe(`bible.search.verses{"count":${listed}}`);
});
