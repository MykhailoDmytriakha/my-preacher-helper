import { bibleHref, bibleHrefForText, leadingReference, namesAPlace, parsePassageEnd, referenceFromText, referencesInText, verseReferences, wayBackKind, wayBackPath } from '@/utils/bibleLink';
import { bibleForCitationMark, BIBLE_IDS } from '@/utils/bibles';

import en from '../../locales/en/translation.json';
import ru from '../../locales/ru/translation.json';
import uk from '../../locales/uk/translation.json';

const query = (href: string | null) => Object.fromEntries(new URL(href ?? '/none', 'https://app.test').searchParams);

describe('bibleHref — a stored reference as a place to open', () => {
  it('explicitly selects a marks owning reading Bible without reusing the numbering parameter', () => {
    expect(query(bibleHref({ book: 'Ruth', bible: 'rst' }, { locale: 'en', readingBible: 'rst' })))
      .toEqual({ book: 'ruth', read: 'rst' });
  });
  it('opens a verse at itself and lights it, in the Bible the reference was written in', () => {
    const href = bibleHref({ bible: 'rst', book: 'Romans', chapter: 16, fromVerse: 21 }, { locale: 'ru', from: '/studies/n1' });
    expect(href?.startsWith('/bible?')).toBe(true);
    expect(query(href)).toEqual({ book: 'romans', at: '16:21', to: '21', tr: 'rst', from: '/studies/n1' });
  });

  it('lights every verse of a passage', () => {
    expect(query(bibleHref({ bible: 'rst', book: 'Romans', chapter: 12, fromVerse: 1, toVerse: 2 }, { locale: 'ru' })))
      .toEqual({ book: 'romans', at: '12:1', to: '2', tr: 'rst' });
  });

  it('opens a whole chapter at its heading and lights nothing', () => {
    expect(query(bibleHref({ bible: 'kjv', book: 'Psalms', chapter: 23 }, { locale: 'en' })))
      .toEqual({ book: 'psalms', at: '23:1', tr: 'kjv' });
  });

  it('opens a whole book at its start', () => {
    expect(query(bibleHref({ book: 'Jude' }, { locale: 'ru' }))).toEqual({ book: 'jude' });
  });

  it('opens an explicit run of whole chapters through its last verse', () => {
    expect(bibleHref({ bible: 'rst', book: 'John', chapter: 3, toChapter: 4 }, { locale: 'ru' }))
      .toBe('/bible?book=john&at=3%3A1&to=4%3A54&tr=rst');
  });

  it('reads a verse over a leftover chapter range, as the reference is printed', () => {
    expect(query(bibleHref({ bible: 'rst', book: 'Luke', chapter: 5, toChapter: 7, fromVerse: 17, toVerse: 26 }, { locale: 'ru' })))
      .toEqual({ book: 'luke', at: '5:17', to: '26', tr: 'rst' });
  });

  it('reads an old reference with no Bible as the interface typed it: its psalm was moved one on', () => {
    // Stored before Bibles were kept: "Пс 50:12" typed in Russian was saved as Psalms 51:12.
    expect(query(bibleHref({ book: 'Psalms', chapter: 51, fromVerse: 12 }, { locale: 'ru' })))
      .toEqual({ book: 'psalms', at: '50:12', to: '12', tr: 'rst' });
  });

  it('finds no place for a book it does not know', () => {
    expect(bibleHref({ book: 'Nowhere', chapter: 1, fromVerse: 1 }, { locale: 'ru' })).toBeNull();
  });
});

describe('bibleHrefForText — a reference kept as typed text', () => {
  it.each([
    ['Рим 16:21', 'ru', { book: 'romans', at: '16:21', to: '21', tr: 'rst' }],
    ['Ин 3:16-18', 'ru', { book: 'john', at: '3:16', to: '18', tr: 'rst' }],
    ['Рим. 8:28', 'uk', { book: 'romans', at: '8:28', to: '28', tr: 'ubio' }],
    ['Rom 8:28', 'en', { book: 'romans', at: '8:28', to: '28', tr: 'kjv' }],
    ['Иуд 3', 'ru', { book: 'jude', at: '1:3', to: '3', tr: 'rst' }],
    ['Пс 22', 'ru', { book: 'psalms', at: '22:1', tr: 'rst' }],
  ] as const)('opens %s (%s)', (raw, locale, expected) => {
    expect(query(bibleHrefForText(raw, { locale }))).toEqual(expected);
  });

  it.each(['', '  ', '3', 'нечто 3:16', 'молитва за семью'])('finds no place in %p', (raw) => {
    expect(bibleHrefForText(raw, { locale: 'ru' })).toBeNull();
  });

  it('reads the number after a book of one chapter as its verse, and a verse given with chapter 1 as is', () => {
    expect(referenceFromText('Иуд 3', 'rst')).toMatchObject({ book: 'Jude', chapter: 1, fromVerse: 3 });
    expect(referenceFromText('Иуд 1:3', 'rst')).toMatchObject({ book: 'Jude', chapter: 1, fromVerse: 3 });
  });
});

describe('leadingReference — the passage a sermon\'s verse names first', () => {
  it.each(['1 - John 4 - 5', '1. - John 4 - 5'])('does not turn the leading text %s into a link', (raw) => {
    expect(leadingReference(raw, { locale: 'en' })).toBeNull();
  });

  it.each(['1-John 4:5', '1‑John 4:5'])('keeps the established glued numbered name in %s', (raw) => {
    expect(leadingReference(raw, { locale: 'en' })?.reference)
      .toEqual({ bible: 'kjv', book: '1 John', chapter: 4, fromVerse: 5 });
  });

  it('keeps both chapters with the U+2010 hyphen', () => {
    expect(leadingReference('Ин.4 ‐ 5', { locale: 'ru' })?.reference)
      .toEqual({ bible: 'rst', book: 'John', chapter: 4, toChapter: 5 });
  });
  it.each([
    ['Song of Songs 2 - 3', 'en', 'Song of Solomon'],
    ['1-е послание к коринфянам 2 – 3', 'ru', '1 Corinthians'],
    ['2-я книга царств 2 - 3', 'ru', '2 Samuel'],
  ] as const)('links the complete opening passage %s', (raw, locale, book) => {
    const text = raw + ': a quotation follows';
    const expected = { book, chapter: 2, toChapter: 3 };
    expect(leadingReference(text, { locale })).toMatchObject({ end: raw.length, reference: expected });
    expect(verseReferences(text, { locale })).toMatchObject([{ raw, reference: expected }]);
  });

  const lead = (text: string, locale: 'ru' | 'uk' | 'en' = 'ru') => {
    const found = leadingReference(text, { locale, from: '/sermons/s1' });
    return found ? { text: text.slice(0, found.end), ...query(found.href) } : null;
  };

  it.each([
    // The shapes the sermons on file have, and the one the form suggests.
    ['Еф 1:15 — «Посему и я, услышав о вашей вере…»', { text: 'Еф 1:15', book: 'ephesians', at: '1:15', to: '15', tr: 'rst', from: '/sermons/s1' }],
    ['Агг 1:5-14: "Посему ныне так говорит Господь"', { text: 'Агг 1:5-14', book: 'haggai', at: '1:5', to: '14', tr: 'rst', from: '/sermons/s1' }],
    ['1 Пар. 4:9–10', { text: '1 Пар. 4:9–10', book: '1-chronicles', at: '4:9', to: '10', tr: 'rst', from: '/sermons/s1' }],
    ['Ин 3:16 Ибо так возлюбил Бог мир', { text: 'Ин 3:16', book: 'john', at: '3:16', to: '16', tr: 'rst', from: '/sermons/s1' }],
    ['Рим 8', { text: 'Рим 8', book: 'romans', at: '8:1', tr: 'rst', from: '/sermons/s1' }],
  ])('reads the opening of %p', (text, expected) => {
    expect(lead(text)).toEqual(expected);
  });

  it('agrees on the first address before a glued quotation or a different numbered book', () => {
    expect(lead('Евр 9:27:"И как…"')).toMatchObject({ text: 'Евр 9:27', book: 'hebrews', at: '9:27', to: '27' });
    for (const join of [' — ', '— ', ' —', '—']) {
      expect(lead('Ин 3:1' + join + '1 Кор 13:4')).toMatchObject({ text: 'Ин 3:1', book: 'john', at: '3:1', to: '1' });
    }
    for (const time of ['Mark 3:15 pm', 'Mark 3,15 pm', 'Mark 3:15 p.m', 'Mark 3:15 p. m.']) {
      expect(lead(time, 'en')).toBeNull();
    }
  });

  it('gives the reference itself with its address, for a screen that shows it in place', () => {
    expect(leadingReference('Рим 12:1-2 Итак умоляю вас', { locale: 'ru' })?.reference).toEqual({ bible: 'rst', book: 'Romans', chapter: 12, fromVerse: 1, toVerse: 2, toChapter: undefined });
  });

  it('reads an English verse in the King James', () => {
    expect(lead('James 1:22 But be ye doers of the word', 'en')).toMatchObject({ text: 'James 1:22', book: 'james', at: '1:22', tr: 'kjv' });
  });

  it.each([
    'Посему и я, услышав о вашей вере',
    'Бытие — книга начал',
    'Ибо так возлюбил Бог мир, что отдал Сына (Ин 3:16)',
    '',
    // A book's name followed by prose and a number is prose: the generous reference parser would read it as John 3–4.
    'Иоанн пришёл 3-4 раза',
    'В 3 часа дня',
  ])('finds no opening reference in %p', (text) => {
    expect(lead(text)).toBeNull();
  });

  // BUG-20261015-spaced-numbered-abbreviation-not-read: the number and the book written apart, and a book two languages abbreviate alike.
  it('reads a numbered book written with a space, and a shared abbreviation in the language of the verse', () => {
    expect(lead('1 Ин 4:8 Бог есть любовь')).toMatchObject({ text: '1 Ин 4:8', book: '1-john', at: '4:8' });
    expect(lead('1 Ів 4:8 Бог є любов', 'uk')).toMatchObject({ text: '1 Ів 4:8', book: '1-john', at: '4:8' });
    expect(lead('1 Цар 19:12 тихий голос', 'uk')).toMatchObject({ book: '1-kings', at: '19:12' });
    expect(lead('1 Цар 3:10 Говори, Господи', 'ru')).toMatchObject({ book: '1-samuel', at: '3:10' });
  });

  // BUG-20261117-scripture-list-shorthand-not-linked: "29:15, 17" opened 29:15–17 with verse 16, "Пс 22:1, 3–5" opened nothing.
  it('ends the opening at a list mark and gives the rest of the list as its own places', () => {
    const places = (text: string) => {
      const found = leadingReference(text, { locale: 'ru' });
      return found ? [[text.slice(0, found.end), query(found.href).at, query(found.href).to], ...(found.rest ?? []).map(each => [each.raw, query(each.href).at, query(each.href).to])] : null;
    };
    expect(places('Притч. 29:15, 17.')).toEqual([['Притч. 29:15', '29:15', '15'], ['17', '29:17', '17']]);
    expect(places('Пс 22:1, 3–5')).toEqual([['Пс 22:1', '22:1', '1'], ['3–5', '22:3', '5']]);
    expect(places('Притч. 1:23; 3:11–12 — обличение')).toEqual([['Притч. 1:23', '1:23', '23'], ['3:11–12', '3:11', '12']]);
    // A comma right after a chapter is the older way to write its verse, not a list.
    expect(lead('Ин 3,16 Ибо так возлюбил')).toMatchObject({ book: 'john', at: '3:16' });
  });

  it('stops where the reference stops: a number after it is a word, a second reference is not the first', () => {
    expect(lead('Ин 3:16 2 ученика')).toMatchObject({ text: 'Ин 3:16', at: '3:16', to: '16' });
    expect(lead('Мф 5:3-12; Лк 6:20')).toMatchObject({ text: 'Мф 5:3-12', book: 'matthew' });
    expect(lead('Песнь Песней 2:1 Я нарцисс Саронский')).toMatchObject({ text: 'Песнь Песней 2:1', book: 'song-of-solomon' });
  });
});

describe('verseReferences — every place a sermon\'s verse names', () => {
  const places = (text: string) => verseReferences(text, { locale: 'ru', from: '/sermons/s1' })
    .map((place) => ({ text: text.slice(place.start, place.end), ...query(place.href) }));

  it('recognizes the short mark that a copy can write in each interface language', () => {
    for (const locale of [en, ru, uk]) {
      for (const bible of BIBLE_IDS) expect(bibleForCitationMark(locale.bible.translations[bible].short)).toBe(bible);
    }
  });

  it.each(['Огиенко', 'УБІО'])('opens a copied quote in the Bible named by its %s mark', (mark) => {
    const verse = `1Цар 3:5 (${mark}): "Й Господь з’явився Соломонові."`;
    expect(verseReferences(verse, { locale: 'ru', written: 'ru', from: '/sermons/s1' }).map(place => ({
      text: verse.slice(place.start, place.end), ...query(place.href),
    }))).toEqual([{ text: '1Цар 3:5', book: '1-kings', at: '3:5', to: '5', tr: 'ubio', visit: 'ubio', from: '/sermons/s1' }]);
  });

  it('applies a mark to the whole shorthand list and leaves later unmarked references alone', () => {
    expect(places('1Цар 3:5, 7 (Огиенко): "Цитата."\n1Цар 3:5: "Другой стих."')).toEqual([
      expect.objectContaining({ text: '1Цар 3:5', book: '1-kings', at: '3:5', visit: 'ubio' }),
      expect.objectContaining({ text: '7', book: '1-kings', at: '3:7', visit: 'ubio' }),
      expect.objectContaining({ text: '1Цар 3:5', book: '1-samuel', at: '3:5', tr: 'rst' }),
    ]);
  });

  it('does not link to a different book if the marked Bible does not contain the chapter', () => {
    expect(places('1Цар 30:4 (Огиенко): "Ошибочный номер главы."')).toEqual([]);
    expect(places('1Цар 30:4, 5 (Огиенко): "Ошибочный номер главы."')).toEqual([]);
  });

  it('keeps the valid head of a marked list in its own book when a later verse is missing', () => {
    expect(places('1Цар 3:5, 40 (Огиенко): "Ошибочный номер стиха."')).toEqual([
      expect.objectContaining({ text: '1Цар 3:5', book: '1-kings', at: '3:5', visit: 'ubio' }),
    ]);
  });

  it('reads a Bible named after the last comma inside the same parentheses and keeps the offsets', () => {
    const text = 'См. (Пс. 22:1, KJV) и (1Цар 3:5, 6, Огиенко).';
    const refs = referencesInText(text, 'ru', 'ru');
    expect(refs.map(r => [text.slice(r.start, r.end), r.reference.book, r.citationBible])).toEqual([
      ['Пс. 22:1', 'Psalms', 'kjv'], ['1Цар 3:5', '1 Kings', 'ubio'], ['6', '1 Kings', 'ubio'],
    ]);
    expect(referencesInText('(1Цар 30:4, 5, Огиенко)', 'ru', 'ru')).toEqual([]);
    expect(referencesInText('(Пс. 22:1, примечание)', 'ru', 'ru')[0].citationBible).toBeUndefined();
  });

  it('reads an explicit mark on a quotation inside ordinary text without adding another mark', () => {
    const result = referencesInText('Прочитайте 1Цар 3:5 (Ohienko).', 'ru', 'ru');
    expect(result).toMatchObject([{ raw: '1Цар 3:5', citationBible: 'ubio', reference: { book: '1 Kings', bible: 'ubio' } }]);
    expect(result[0]).not.toHaveProperty('writtenIn');
  });

  // Feedback 2026-12-01, «Текст не подсвечивается для открытия в библии»: the second passage stayed words.
  it('links a second passage on its own line, each to its own place', () => {
    const verse = 'Евр 9:27: "И как человекам положено однажды умереть, а потом суд,";\n1Кор 15:53: "Ибо тленному сему надлежит облечься в нетление, и смертному сему облечься в бессмертие."';
    expect(places(verse)).toEqual([
      expect.objectContaining({ text: 'Евр 9:27', book: 'hebrews', at: '9:27' }),
      expect.objectContaining({ text: '1Кор 15:53', book: '1-corinthians', at: '15:53' }),
    ]);
  });

  it('separates the comma notation for a verse from a following list of verses', () => {
    expect(places('Ин 3,16,18:«Цитата»')).toEqual([
      expect.objectContaining({ text: 'Ин 3,16', at: '3:16', to: '16' }),
      expect.objectContaining({ text: '18', at: '3:18', to: '18' }),
    ]);
    expect(verseReferences('John 3,016,000 books', { locale: 'en' })).toEqual([]);
  });

  it('links a passage after a semicolon and one the verse names after its quote', () => {
    expect(places('Мф 5:3-12; Лк 6:20').map((place) => place.text)).toEqual(['Мф 5:3-12', 'Лк 6:20']);
    expect(places('«Ибо так возлюбил Бог мир» (Ин 3:16)').map((place) => place.text)).toEqual(['Ин 3:16']);
  });

  it('reads the opening as before: a list in one book, and a quote that names no place', () => {
    expect(places('Притч. 1:23; 3:11–12 — обличение и наставление').map((place) => place.text)).toEqual(['Притч. 1:23', '3:11–12']);
    expect(places('Пс 22:1 — «Господь — Пастырь мой»').map((place) => place.text)).toEqual(['Пс 22:1']);
    expect(places('Ин 3:16 2 ученика').map((place) => place.text)).toEqual(['Ин 3:16']);
    expect(places('Господь — Пастырь мой')).toEqual([]);
  });
});

describe('referencesInText — every reference a text names', () => {
  it('links a real spaced chapter range while leaving lookalike prose and numbering alone', () => {
    const text = 'Read 1 John 4 - 5 and pray.\nMark appointment 4-5\n1 - John 4 - 5\n1. - John 4 - 5';
    expect(referencesInText(text, 'en').map(({ raw, reference }) => [raw, reference]))
      .toEqual([['1 John 4 - 5', { bible: 'kjv', book: '1 John', chapter: 4, toChapter: 5 }]]);
  });

  it('links precisely the whole range with the U+2010 hyphen', () => {
    expect(referencesInText('Прочитайте Ин 4‐5 и помолитесь.', 'ru').map(({ raw, reference }) => [raw, reference]))
      .toEqual([['Ин 4‐5', { bible: 'rst', book: 'John', chapter: 4, toChapter: 5 }]]);
  });

  const found = (text: string, locale: 'ru' | 'uk' | 'en' = 'ru') =>
    referencesInText(text, locale).map(({ start, end, raw, reference }) => {
      expect(text.slice(start, end)).toBe(raw);
      const { book, chapter, fromVerse, endChapter, toVerse } = reference;
      return [raw, `${book} ${chapter}${fromVerse ? `:${fromVerse}` : ''}${endChapter ? `-${endChapter}:${toVerse}` : toVerse ? `-${toVerse}` : ''}`];
    });

  it('ends a named reference before a quotation glued to its colon', () => {
    expect(found('И прочитали Евр 9:27:"И как…"')).toEqual([['Евр 9:27', 'Hebrews 9:27']]);
    expect(found('Так сказано в Евр 9:27:«И как…»')).toEqual([['Евр 9:27', 'Hebrews 9:27']]);
    expect(found('Не адрес Ин 3:16:/test')).toEqual([]);
  });

  it('links an unspaced chapter and verse written with a comma in prose', () => {
    expect(found('Мф 5:3;\nИн 3,16')).toEqual([['Мф 5:3', 'Matthew 5:3'], ['Ин 3,16', 'John 3:16']]);
    expect(found('Ин 3:16,18,20')).toEqual([['Ин 3:16', 'John 3:16'], ['18', 'John 3:18'], ['20', 'John 3:20']]);
    expect(found('Рим 13, 15')).toEqual([['Рим 13', 'Romans 13']]);
    expect(found('John 3,016 students', 'en')).toEqual([]);
    expect(found('John 3,016,000 books', 'en')).toEqual([]);
    expect(found('Прочли Пс 118,105,106.')).toEqual([['Пс 118,105', 'Psalms 118:105'], ['106', 'Psalms 118:106']]);
    expect(found('Read Psalm 119,105,106.', 'en')).toEqual([['Psalm 119,105', 'Psalms 119:105'], ['106', 'Psalms 119:106']]);
    expect(found('Read Ів 3,16,18 й 1 Кор 13:4.', 'uk')).toEqual([
      ['Ів 3,16', 'John 3:16'], ['18', 'John 3:18'], ['1 Кор 13:4', '1 Corinthians 13:4'],
    ]);
  });

  it('leaves the number of a second book outside the first passage', () => {
    for (const join of [' — ', '— ', ' —', '—']) {
      expect(found('Ин 3:1' + join + '1 Кор 13:4')).toEqual([['Ин 3:1', 'John 3:1'], ['1 Кор 13:4', '1 Corinthians 13:4']]);
      expect(found('Ин 3:1' + join + '1Кор 13:4')).toEqual([['Ин 3:1', 'John 3:1'], ['1Кор 13:4', '1 Corinthians 13:4']]);
    }
    expect(found('1 John 4:1—2 Corinthians 4:2—1 Peter 1:1', 'en')).toEqual([
      ['1 John 4:1', '1 John 4:1'], ['2 Corinthians 4:2', '2 Corinthians 4:2'], ['1 Peter 1:1', '1 Peter 1:1'],
    ]);
    expect(found('Притч 1:23; 3:11 — 1 Кор 13:4')).toEqual([
      ['Притч 1:23', 'Proverbs 1:23'], ['3:11', 'Proverbs 3:11'], ['1 Кор 13:4', '1 Corinthians 13:4'],
    ]);
    expect(found('Ис 52:13 — 53:12')).toEqual([['Ис 52:13 — 53:12', 'Isaiah 52:13-53:12']]);
    expect(found('Прочли Ис 52:13 — 53:12 — 1 Кор 13:4.')).toEqual([
      ['Ис 52:13 — 53:12', 'Isaiah 52:13-53:12'], ['1 Кор 13:4', '1 Corinthians 13:4'],
    ]);
    expect(found('Ин 3:1–4 прочитали вслух')).toEqual([['Ин 3:1–4', 'John 3:1-4']]);
  });

  it('keeps a clock time next to a name out of the links', () => {
    expect(found('Call Mark 3:15 pm. Read Mark 3:15.', 'en')).toEqual([['Mark 3:15', 'Mark 3:15']]);
    expect(found('Mark 3:15 p.m.; John 3:16\nAm I saved?', 'en')).toEqual([['John 3:16', 'John 3:16']]);
  });

  it('finds a reference inside a sentence, without the words or marks around it', () => {
    expect(found('Прочитайте Рим 12:1–2 и обсудите.')).toEqual([['Рим 12:1–2', 'Romans 12:1-2']]);
    expect(found('Прочитаем вместе (1 Кор 13:4–7).')).toEqual([['1 Кор 13:4–7', '1 Corinthians 13:4-7']]);
    expect(found('**Рим 8:28** — главный стих')).toEqual([['Рим 8:28', 'Romans 8:28']]);
    expect(found('«Деян. 2:42–47»')).toEqual([['Деян. 2:42–47', 'Acts 2:42-47']]);
  });

  it('finds every reference of a list, joined by commas, semicolons or a word', () => {
    expect(found('Рим 13, Еф 6')).toEqual([['Рим 13', 'Romans 13'], ['Еф 6', 'Ephesians 6']]);
    expect(found('Рим 13 и Еф 6:10–18')).toEqual([['Рим 13', 'Romans 13'], ['Еф 6:10–18', 'Ephesians 6:10-18']]);
    expect(found('Римлянам 12:1-2; Матфея 5:3')).toEqual([['Римлянам 12:1-2', 'Romans 12:1-2'], ['Матфея 5:3', 'Matthew 5:3']]);
    expect(found('Read Romans 8:28 and John 3', 'en')).toEqual([['Romans 8:28', 'Romans 8:28'], ['John 3', 'John 3']]);
  });

  it('reads the forms people write: a numbered book apart or together, a whole name, a Psalm by its word', () => {
    expect(found('1Ин 4:8 и 1 Иоанна 4:16')).toEqual([['1Ин 4:8', '1 John 4:8'], ['1 Иоанна 4:16', '1 John 4:16']]);
    expect(found('Песнь Песней 2:1 и Псалом 22')).toEqual([['Песнь Песней 2:1', 'Song of Solomon 2:1'], ['Псалом 22', 'Psalms 22']]);
    // The number after a book of one chapter is its verse.
    expect(found('Иуд 3.')).toEqual([['Иуд 3', 'Jude 1:3']]);
    // BUG-20261015-joshua-short-form-not-read.
    expect(found('Раав и алая верёвка: Нав. 2:18.')).toEqual([['Нав. 2:18', 'Joshua 2:18']]);
  });

  it('reads a reference as the app prints it, the book glued to its numbers', () => {
    expect(found('Рим.12:1-2')).toEqual([['Рим.12:1-2', 'Romans 12:1-2']]);
    expect(found('Мф.5:3–4 и Ин3:16, 1Ин3:16')).toEqual([['Мф.5:3–4', 'Matthew 5:3-4'], ['Ин3:16', 'John 3:16'], ['1Ин3:16', '1 John 3:16']]);
  });

  it('reads a whole chapter that ends its phrase, is called a chapter, or joins the next reference', () => {
    expect(found('Чтение: Рим 12. Вопросы ниже')).toEqual([['Рим 12', 'Romans 12']]);
    expect(found('Прочитайте Римлянам 12 главу')).toEqual([['Римлянам 12', 'Romans 12']]);
    expect(found('Пс 22 и Пс 23')).toEqual([['Пс 22', 'Psalms 22'], ['Пс 23', 'Psalms 23']]);
    expect(found('Рим 8:28;Еф 4:1')).toEqual([['Рим 8:28', 'Romans 8:28'], ['Еф 4:1', 'Ephesians 4:1']]);
  });

  it('keeps a passage across a chapter end whole', () => {
    // BUG-20261015-cross-chapter-passage-misread: the parser would read it as Isaiah 52:13–53.
    expect(found('Ис 52:13–53:12')).toEqual([['Ис 52:13–53:12', 'Isaiah 52:13-53:12']]);
  });

  it.each([
    // A chapter alone followed by an ordinary word is prose: a count, a name, never guessed.
    'Даниил 3 года молился',
    'Иов 2 секунды молчал',
    'John 3 times',
    'Job 2 children',
    'Прочитайте Рим 12 вместе',
    // A book is named exactly, never by its first letters.
    'A 2 point plan',
    'see A 2.',
    // Addresses and identifiers.
    'John3@example.com',
    '//John3',
    'Ин3_test',
    'john3.com',
    // A book's name must read as a book by itself.
    'Иоанн пришёл 3-4 раза',
    'В 2023 году глава 3 была',
    // A place the book does not have.
    'Рим 25',
    'Рим 8:999',
    'Откр 22-999999999999',
    // Times, dates, a name before a comma, a link.
    'в 3:30 встреча',
    'Рим, 12 апостолов',
    'https://x.com/Рим 12',
    '',
  ])('finds nothing in %p', (text) => {
    expect(found(text)).toEqual([]);
  });

  it('stops where the reference stops', () => {
    expect(found('Ин 3:16 2 ученика')).toEqual([['Ин 3:16', 'John 3:16']]);
  });

  // BUG-20261117-scripture-list-shorthand-not-linked: only the first place of a list became a link.
  it('reads the rest of a list in the same book: a chapter after a semicolon, a verse after a comma', () => {
    expect(found('Притч. 1:23; 3:11–12; 9:8–9; 12:1; 13:1; 15:5; 15:31–32; 25:12; 27:5–6.')).toEqual([
      ['Притч. 1:23', 'Proverbs 1:23'], ['3:11–12', 'Proverbs 3:11-12'], ['9:8–9', 'Proverbs 9:8-9'],
      ['12:1', 'Proverbs 12:1'], ['13:1', 'Proverbs 13:1'], ['15:5', 'Proverbs 15:5'],
      ['15:31–32', 'Proverbs 15:31-32'], ['25:12', 'Proverbs 25:12'], ['27:5–6', 'Proverbs 27:5-6'],
    ]);
    expect(found('Притч. 10:13; 13:24; 19:18–19; 20:30; 22:15; 23:13–14; 26:3; 29:15, 17.')).toEqual([
      ['Притч. 10:13', 'Proverbs 10:13'], ['13:24', 'Proverbs 13:24'], ['19:18–19', 'Proverbs 19:18-19'],
      ['20:30', 'Proverbs 20:30'], ['22:15', 'Proverbs 22:15'], ['23:13–14', 'Proverbs 23:13-14'],
      ['26:3', 'Proverbs 26:3'], ['29:15', 'Proverbs 29:15'], ['17', 'Proverbs 29:17'],
    ]);
    expect(found('Пс 22:1, 3–5')).toEqual([['Пс 22:1', 'Psalms 22:1'], ['3–5', 'Psalms 22:3-5']]);
    expect(found('Ин 3:16, 5:24')).toEqual([['Ин 3:16', 'John 3:16'], ['5:24', 'John 5:24']]);
    expect(found('Мф 5:3,4')).toEqual([['Мф 5:3', 'Matthew 5:3'], ['4', 'Matthew 5:4']]);
    expect(found('Рим 8; 12')).toEqual([['Рим 8', 'Romans 8'], ['12', 'Romans 12']]);
    expect(found('Рим 12:1-2; Еф 4:1; 5:1')).toEqual([['Рим 12:1-2', 'Romans 12:1-2'], ['Еф 4:1', 'Ephesians 4:1'], ['5:1', 'Ephesians 5:1']]);
    expect(found('Prov 1:23; 3:11-12', 'en')).toEqual([['Prov 1:23', 'Proverbs 1:23'], ['3:11-12', 'Proverbs 3:11-12']]);
    // The next line is not what the numbers count: "Am" there is a word, not a time of day.
    expect(found('John 3:16; 5:24\nAm I saved?', 'en')).toEqual([['John 3:16', 'John 3:16'], ['5:24', 'John 5:24']]);
  });

  it.each([
    // After a whole chapter a comma is ambiguous: "Рим 13, 15" is Romans 13:15 in the older notation.
    ['Рим 13, 15', [['Рим 13', 'Romans 13']]],
    // A number followed by what it counts is a count.
    ['Ин 3:16, 3 раза', [['Ин 3:16', 'John 3:16']]],
    ['Ин 3:16, 2023 год', [['Ин 3:16', 'John 3:16']]],
    // A place the book does not have ends the list.
    ['Ин 3:16; 99:1; 4:1', [['Ин 3:16', 'John 3:16']]],
    // Words between end the list: the numbers after them belong to no book.
    ['Ин 3:16 и потом 3:30', [['Ин 3:16', 'John 3:16']]],
    // A time of day, a share, a numbered point on the next line.
    ['Ин 3:16; 10:30 утра встреча', [['Ин 3:16', 'John 3:16']]],
    ['Read John 3:16; 10:30 am', [['John 3:16', 'John 3:16']]],
    ['Обсудили Ин 3:16, 10% группы', [['Ин 3:16', 'John 3:16']]],
    ['Ин 3:16;\n1. Любовь Бога', [['Ин 3:16', 'John 3:16']]],
  ])('ends the list where it ends: %p', (text, expected) => {
    expect(found(text)).toEqual(expected);
  });

  it('marks the rest of a list with the Bible of its first place, and only where the first is marked', () => {
    // A Synodal Psalm read under an English interface: every place of the list is in the Synodal.
    expect(referencesInText('Пс 22:1; 23:1', 'en').map(each => each.writtenIn)).toEqual(['rst', 'rst']);
    expect(referencesInText('Притч. 1:23; 3:11–12', 'ru').map(each => each.writtenIn)).toEqual([undefined, undefined]);
  });

  it('reads a long text at once', () => {
    const text = 'Прочитайте Рим 12:1–2 и обсудите, что значит жить по Еф 4:1. Иов 2 раза сказал. '.repeat(250);
    const started = Date.now();
    expect(found(text)).toHaveLength(500);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('namesAPlace — a reference with somewhere to open', () => {
  it('needs the chapter, the verse it starts at, and a chapter range that ends in the book', () => {
    // In its own Bible: Romans 16 has 24 verses in the Synodal and 27 in the King James.
    expect(namesAPlace({ bible: 'rst', book: 'Romans', chapter: 16, fromVerse: 24 })).toBe(true);
    expect(namesAPlace({ bible: 'rst', book: 'Romans', chapter: 16, fromVerse: 27 })).toBe(false);
    expect(namesAPlace({ bible: 'kjv', book: 'Romans', chapter: 16, fromVerse: 27 })).toBe(true);
    expect(namesAPlace({ bible: 'rst', book: 'Romans', chapter: 17 })).toBe(false);
    expect(namesAPlace({ bible: 'rst', book: 'Romans', chapter: 8, fromVerse: 40 })).toBe(false);
    expect(namesAPlace({ bible: 'rst', book: 'Matthew', chapter: 5, toChapter: 7 })).toBe(true);
    expect(namesAPlace({ bible: 'rst', book: 'Revelation', chapter: 21, toChapter: 23 })).toBe(false);
    expect(namesAPlace({ bible: 'rst', book: 'Romans' })).toBe(false);
  });
});

describe('the way back', () => {
  it.each(['/studies/n1', '/studies?tag=hope', '/care/orders/o1'])('keeps a path inside the app: %s', (path) => {
    expect(wayBackPath(path)).toBe(path);
  });

  it('keeps the query and the anchor of the screen it came from', () => {
    expect(wayBackPath('/sermons/s1/plan/manual?source=note')).toBe('/sermons/s1/plan/manual?source=note');
  });

  // A browser drops tabs and newlines from a URL and reads a backslash as a slash: each of these starts with one slash and leads to another host.
  it.each(['https://evil.example/x', '//evil.example/x', '/\\evil.example', '/\t/evil.example/x', '/\n/evil.example/x', '/\r//evil.example', '/a/..//evil.example/x', '/..//evil.example', '/%2e%2e//evil.example', 'studies/n1', '', null, undefined])('refuses %p', (path) => {
    expect(wayBackPath(path)).toBeNull();
  });

  it('names the screen it leads to', () => {
    expect(wayBackKind('/studies/n1')).toBe('note');
    expect(wayBackKind('/studies?tag=hope')).toBe('notes');
    expect(wayBackKind('/studies')).toBe('notes');
    // An analysis open over Studies' list, left for its passage by «В Библии» (the owner, 03.11): the way back is to it.
    expect(wayBackKind('/studies?tab=analyses&analysis=a1&mode=view')).toBe('analysis');
    expect(wayBackKind('/studies?analysis=a1')).toBe('analysis');
    expect(wayBackKind('/studies?tab=analyses')).toBe('notes');
    expect(wayBackKind('/sermons/s1')).toBe('sermon');
    expect(wayBackKind('/sermons/s1/plan')).toBe('plan');
    expect(wayBackKind('/sermons/s1/plan/manual')).toBe('plan');
    expect(wayBackKind('/sermons/s1/planner')).toBe('sermon');
    expect(wayBackKind('/groups/g1')).toBe('group');
    expect(wayBackKind('/care/orders/o1')).toBe('order');
    expect(wayBackKind('/dashboard')).toBe('page');
  });

  it('reads the last verse of a passage from the address', () => {
    expect(parsePassageEnd('21')).toBe(21);
    expect(parsePassageEnd('0')).toBeNull();
    expect(parsePassageEnd('2a')).toBeNull();
    expect(parsePassageEnd(null)).toBeNull();
  });
});
