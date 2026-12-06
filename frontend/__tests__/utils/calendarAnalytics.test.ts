import { extractBookIdsFromVerse } from '@/components/calendar/calendarAnalytics';

describe('calendarAnalytics', () => {
    const locale = 'ru';

    describe('extractBookIdsFromVerse', () => {
        it('should extract correct book IDs from various verse strings', () => {
            expect(extractBookIdsFromVerse('Мф 1:1', locale)).toEqual(['Matthew']);
            expect(extractBookIdsFromVerse('Рим 8:1-2', locale)).toEqual(['Romans']);
            expect(extractBookIdsFromVerse('Евр 9:27-28', locale)).toEqual(['Hebrews']);
        });

        it('handles inflections for long book names', () => {
            // "Второзаконии" (prepositional) vs "Второзаконие" (canonical)
            expect(extractBookIdsFromVerse('Второзаконии 12:1', locale)).toContain('Deuteronomy');
            expect(extractBookIdsFromVerse('Откровении 1:1', locale)).toContain('Revelation');
        });

        it('handles merging of digits and letters (merged tokens)', () => {
            expect(extractBookIdsFromVerse('1Ин 1:1', locale)).toContain('1 John');
            expect(extractBookIdsFromVerse('Рим1:1', locale)).toContain('Romans');
        });

        it('handles keywords instead of just numeric tokens', () => {
            expect(extractBookIdsFromVerse('в Римлянам главе 12', locale)).toContain('Romans');
            expect(extractBookIdsFromVerse('Матфея стих 5', locale)).toContain('Matthew');
        });

        it('avoids false positives with common words', () => {
            // "осуждения" should NOT match "Hosea" (Осия) if not followed by a reference
            expect(extractBookIdsFromVerse('Нет никакого осуждения', locale)).not.toContain('Hosea');
        });

        it('supports multiple books and various separators', () => {
            const verse = 'Мф 1:1; Мк 2:2, Лук 3:3. Ин 4:4';
            const result = extractBookIdsFromVerse(verse, locale);
            expect(result).toContain('Matthew');
            expect(result).toContain('Mark');
            expect(result).toContain('Luke');
            expect(result).toContain('John');
        });

        it('prevents bridged token false positives', () => {
            // "3 Ин" should not be matched as "3 John" if "3" is clearly a chapter/verse of "Luke"
            const verse = 'Лук 3:3 Ин 4:4';
            const result = extractBookIdsFromVerse(verse, locale);
            expect(result).not.toContain('3 John');
            expect(result).toContain('Luke');
            expect(result).toContain('John');
        });

        it('handles 1-token matches for merged prefix', () => {
            // "Рим1" should match Romans
            expect(extractBookIdsFromVerse('Рим1', locale)).toContain('Romans');
        });

        it('handles exact matches even with digits', () => {
            expect(extractBookIdsFromVerse('1Кор 1:1', locale)).toContain('1 Corinthians');
        });

        it('handles only book name without reference if it is the only content', () => {
            expect(extractBookIdsFromVerse('Матфея', locale)).toEqual(['Matthew']);
        });

        it('returns empty array for empty or invalid input', () => {
            expect(extractBookIdsFromVerse('', locale)).toEqual([]);
            expect(extractBookIdsFromVerse('   ', locale)).toEqual([]);
            expect(extractBookIdsFromVerse('random text', locale)).toEqual([]);
        });

        it('uses fallback resolver if no matches found via tokens', () => {
            // Let's find something that resolveBookIdFromVerse might catch but tokenization might miss
            // Actually extractBookIdsFromVerse calls resolveBookIdFromVerse at the end.
            expect(extractBookIdsFromVerse('Бытие', locale)).toContain('Genesis');
        });

        it('handles multi-word book names like "1 Паралипоменон"', () => {
            expect(extractBookIdsFromVerse('1Пар 1:1', locale)).toContain('1 Chronicles');
            expect(extractBookIdsFromVerse('1 Паралипоменон 1:1', locale)).toContain('1 Chronicles');
        });
    });

    describe('parseDateInfo', () => {
        const { parseDateInfo } = require('@/components/calendar/calendarAnalytics');
        it('handles ISO dates (YYYY-MM-DD)', () => {
            expect(parseDateInfo('2024-05-15')).toEqual({ year: 2024, monthKey: '2024-05', monthOnly: '05' });
        });
        it('handles dot-separated dates (DD.MM.YYYY)', () => {
            expect(parseDateInfo('15.06.2024')).toEqual({ year: 2024, monthKey: '2024-06', monthOnly: '06' });
        });
        it('handles partial ISO (YYYY-MM)', () => {
            expect(parseDateInfo('2024-07')).toEqual({ year: 2024, monthKey: '2024-07', monthOnly: '07' });
        });
    });

    describe('Analytics Computation', () => {
        const { computeAnalyticsStats, buildBookPreachEntries, buildMonthlyPreachEntries } = require('@/components/calendar/calendarAnalytics');

        const mockSermonsByDate = {
            '2024-01-10': [
                {
                    id: 's1',
                    title: 'Title 1',
                    verse: 'Мф 1:1',
                    date: '2024-01-01',
                    isPreached: true,
                    preachDates: [
                        { id: 'pd1', date: '2024-01-10', church: { name: 'Church A', city: 'City A' } }
                    ]
                }
            ],
            '2024-02-15': [
                {
                    id: 's2',
                    title: 'Title 2',
                    verse: 'Рим 8:1',
                    date: '2024-02-10',
                    isPreached: true,
                    preachDates: [
                        { id: 'pd2', date: '2024-02-15', church: { name: 'Church B' } }
                    ]
                }
            ]
        };

        it('computeAnalyticsStats correctly aggregates data', () => {
            const stats = computeAnalyticsStats({
                sermonsByDate: mockSermonsByDate,
                selectedYear: 2024,
                locale: 'ru'
            });

            expect(stats.totalPreachings).toBe(2);
            expect(stats.avgPrepTime).toBeGreaterThan(0);
            expect(stats.topChurches[0][0]).toContain('Church');
            expect(stats.bibleBookCounts['Matthew']).toBe(1);
            expect(stats.bibleBookCounts['Romans']).toBe(1);
        });

        it('computeAnalyticsStats handles "all" years', () => {
            const stats = computeAnalyticsStats({
                sermonsByDate: mockSermonsByDate,
                selectedYear: 'all',
                locale: 'ru'
            });
            expect(stats.totalPreachings).toBe(2);
        });

        it('buildBookPreachEntries correctly organizes entries', () => {
            const entries = buildBookPreachEntries({
                sermonsByDate: mockSermonsByDate,
                selectedYear: 2024,
                locale: 'ru'
            });

            expect(entries['Matthew']).toHaveLength(1);
            expect(entries['Romans']).toHaveLength(1);
            expect(entries['Matthew'][0].sermon.id).toBe('s1');
        });

        it('buildMonthlyPreachEntries correctly organizes entries by month', () => {
            const entries = buildMonthlyPreachEntries({
                sermonsByDate: mockSermonsByDate,
                selectedYear: 2024
            });

            expect(entries['2024-01']).toHaveLength(1);
            expect(entries['2024-02']).toHaveLength(1);
            expect(entries['2024-01'][0].sermon.id).toBe('s1');
        });
    });
});

// BUG-20261015-spaced-numbered-abbreviation-not-read: "1Цар" is 1 Samuel in Russian and 1 Kings in Ukrainian;
// written with a space, the Ukrainian one fell to the Russian reading before its own was tried.
describe('a numbered book abbreviated alike in two languages', () => {
  it.each([
    ['1 Цар 19:12', 'uk', '1 Kings'],
    ['1Цар 19:12', 'uk', '1 Kings'],
    ['2 Цар 2:11', 'uk', '2 Kings'],
    ['1 Цар 3:10', 'ru', '1 Samuel'],
    ['3 Цар 19:12', 'ru', '1 Kings'],
  ])('reads %p in %s as %s', (verse, locale, book) => {
    expect(extractBookIdsFromVerse(verse, locale)).toEqual([book]);
  });

  // Codex review 2026-10-15: the language arrives as "ru-RU" from the cookie too, and the new lookup threw on it.
  it.each([
    ['Ин 3:16', 'ru-RU', 'John'],
    ['1 Цар 19:12', 'uk-UA', '1 Kings'],
    ['John 3:16', 'en-US', 'John'],
  ])('reads %p with the regional language %s', (verse, locale, book) => {
    expect(extractBookIdsFromVerse(verse, locale)).toEqual([book]);
  });
});

/*
 * The calendar reads a sermon's verse with the one reader of book names (case 2026-10-12-block-diagram, L4; Codex
 * review 2026-10-27): its own guess read the Ukrainian «Ав.» as Obadiah and «1 Мойс.» as nothing.
 */
describe('calendarAnalytics reads a book the way the rest of the app does', () => {
  it.each([
    ['Ав 2:4', 'Habakkuk'],
    ['1 Мойс. 3:15', 'Genesis'],
    ['Пр. 3:5', 'Proverbs'],
  ])('reads %p in Ukrainian', (verse, book) => {
    expect(extractBookIdsFromVerse(verse, 'uk')).toEqual([book]);
  });

  // Codex review 2026-10-27: a name glued to its numbers was read only when the name was the book's own.
  it.each([
    ['Обявлення3:20', 'uk', 'Revelation'],
    ['1Мойс3:15', 'uk', 'Genesis'],
    ['1Кор13:4', 'ru', '1 Corinthians'],
    ['1М3:15', 'uk', 'Genesis'],
    ['5М3:15', 'uk', 'Deuteronomy'],
  ])('reads %p glued to its numbers (%s)', (verse, locale, book) => {
    expect(extractBookIdsFromVerse(verse, locale)).toEqual([book]);
  });
});


// BUG-20261027-calendar-glued-chapter-refs: the number belongs to its name even without a later numeric token.
describe('calendar books from canonical places and existing calendar-only forms', () => {
  it.each([
    ['Рим8;1Кор13', 'ru', ['Romans', '1 Corinthians']],
    ['Рим8-9;1Кор13-14', 'ru', ['Romans', '1 Corinthians']],
    ['Romans8;1Cor13', 'en', ['Romans', '1 Corinthians']],
    ['Рим8;Рим9;1Кор13;Рим8', 'ru', ['Romans', '1 Corinthians']],
    ['Ав2;1М3', 'uk', ['Habakkuk', 'Genesis']],
    ['Второзаконии 12:1;Рим8', 'ru', ['Deuteronomy', 'Romans']],
    ['John3:16;Матфея стих 5', 'ru', ['John', 'Matthew']],
    ['3ст;word3:20', 'ru', []],
    ['John3:16;word3:20', 'en', ['John']],
    ['John3:16;Job', 'en', ['John']],
  ])('reads %p with %s without changing existing valid forms', (verse, locale, books) => {
    expect(extractBookIdsFromVerse(verse, locale)).toEqual(books);
  });

  it('uses the same unique books for analytics counts and their sermon lists', () => {
    const { computeAnalyticsStats, buildBookPreachEntries } = require('@/components/calendar/calendarAnalytics');
    const verses = ['Рим8;1Кор13', 'Рим8-9;1Кор13-14', 'Рим8;Рим9;1Кор13', '3ст;word3:20'];
    const sermonsByDate = Object.fromEntries(verses.map((verse, index) => {
      const date = `2026-01-${10 + index}`;
      return [date, [{ id: `glued-${index}`, title: `Reading ${index}`, verse, date, isPreached: true,
        preachDates: [{ id: `day-${index}`, date, status: 'preached', church: { id: 'test-church', name: 'Test Church' }, createdAt: date }] }]];
    }));
    const before = JSON.stringify(sermonsByDate);
    const input = { sermonsByDate, selectedYear: 2026, locale: 'ru' };
    const stats = computeAnalyticsStats(input);
    const entries = buildBookPreachEntries(input);
    expect(stats.totalPreachings).toBe(4);
    expect(Object.fromEntries(Object.entries(stats.bibleBookCounts).filter(([, count]) => count !== 0))).toEqual({ Romans: 3, '1 Corinthians': 3 });
    for (const book of ['Romans', '1 Corinthians']) {
      expect(entries[book].map(({ sermon }: { sermon: { id: string } }) => sermon.id)).toEqual(['glued-2', 'glued-1', 'glued-0']);
    }
    expect(Object.keys(entries).sort()).toEqual(['1 Corinthians', 'Romans']);
    expect(JSON.stringify(sermonsByDate)).toBe(before);
  });
});

// BUG-20261205-calendar-books-from-verse-words: a sermon's verse is often its whole text now («Выбрать из Библии»,
// a note's places); the words of the verse are prose and name no book.
describe('calendar books of a verse quoted in full', () => {
  it.each([
    ['Деян 24:1–27: "…Анания со старейшинами и с некоторым ритором Тертуллом…"', ['Acts']],
    ['Деян 19:1–10: "…нисшел на них Дух Святый, и они стали говорить иными языками и пророчествовать."', ['Acts']],
    ['Деян 18:2–11: "…кровь ваша на главах ваших; я чист…"', ['Acts']],
    ['2Кор 1:8–10: "…Который и избавил нас от столь близкой смерти…"', ['2 Corinthians']],
    ['2Кор 11:32: "…и я в корзине был спущен из окна по стене…"', ['2 Corinthians']],
  ])('counts only the quoted place: %s', (verse, books) => {
    expect(extractBookIdsFromVerse(verse, 'ru')).toEqual(books);
  });

  it('still reads the spoken forms: «главе 12», «стих 5», «гл. 3»', () => {
    expect(extractBookIdsFromVerse('в Римлянам главе 12', 'ru')).toEqual(['Romans']);
    expect(extractBookIdsFromVerse('Матфея стих 5', 'ru')).toEqual(['Matthew']);
    expect(extractBookIdsFromVerse('Матфея гл. 3', 'ru')).toEqual(['Matthew']);
  });
});

describe('the word that says a reference follows needs its number', () => {
  it.each([
    ['Ин 20:7: "…и плат, который был на главе Его…"', 'ru', ['John']],
    ['У Матвія, розділи 5–7', 'uk', ['Matthew']],
    ['Матфея гл.5', 'ru', ['Matthew']],
  ])('%s', (verse, locale, books) => {
    expect(extractBookIdsFromVerse(verse, locale)).toEqual(books);
  });
});

describe('spoken chapter forms the calendar has always read', () => {
  it.each([
    ['Працюємо з Матвієм, розділом 5', 'uk', ['Matthew']],
    ['Matthew, chapter V', 'en', ['Matthew']],
    ['Matthew, chapter five', 'en', ['Matthew']],
    ['У Матфея, гл. 5-й', 'ru', ['Matthew']],
  ])('%s', (verse, locale, books) => {
    expect(extractBookIdsFromVerse(verse, locale)).toEqual(books);
  });
});
