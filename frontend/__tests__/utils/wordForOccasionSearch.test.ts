import { OCCASIONS, occasionById } from '@/utils/wordForOccasion';
import { SEED_REFERENCES, queryWords, searchOccasions, wordsEchoing, type OccasionReference, type SearchableTopic } from '@/utils/wordForOccasionSearch';

import seed from '../../app/utils/wordForOccasionWords.json';
import en from '../../locales/en/translation.json';
import ru from '../../locales/ru/translation.json';
import uk from '../../locales/uk/translation.json';

type Names = Record<string, string>;
const topicsIn = (names: Names): SearchableTopic[] => OCCASIONS.map((occasion) => ({ id: occasion.id, name: names[occasion.id] }));
const RU = topicsIn(ru.careWord.topics as Names);
const UK = topicsIn(uk.careWord.topics as Names);
const EN = topicsIn(en.careWord.topics as Names);

const ids = (typed: string, topics: SearchableTopic[] = RU, references: readonly OccasionReference[] = SEED_REFERENCES) =>
  searchOccasions(typed, topics, references).hits.map((hit) => hit.id);

describe('word for the occasion — the search', () => {
  it('cuts a typed line into the words that search, service words and two-letter words left out', () => {
    expect(queryWords('Трагедия после аварии')).toEqual(['трагедия', 'аварии']);
    expect(queryWords('for the funeral of my father')).toEqual(['funeral', 'father']);
    expect(queryWords('ад')).toEqual([]);
    expect(queryWords('похороны, похороны!')).toEqual(['похороны']);
  });

  it('finds the topics for a funeral, though no heading says "funeral" — the common base points there', () => {
    const found = ids('похороны');
    expect(found.slice(0, 3)).toEqual(['bereaved', 'copingWithDeath', 'death']);
    expect(found).toEqual(expect.arrayContaining(['christHisResurrection', 'eternalLife', 'heaven']));
    // Any form of the word, and a word still being typed.
    expect(ids('похоронах').slice(0, 3)).toEqual(['bereaved', 'copingWithDeath', 'death']);
    expect(ids('похор')[0]).toBe('bereaved');
  });

  it('reads a situation word by word: topics both words found stand first, and each word says whether it found', () => {
    const search = searchOccasions('трагедия после аварии', RU, SEED_REFERENCES);
    expect(search.words).toEqual(['трагедия', 'аварии']);
    expect([...search.found].sort()).toEqual(['аварии', 'трагедия']);
    const both = search.hits.filter((hit) => hit.words.length === 2).map((hit) => hit.id);
    expect(both).toEqual(expect.arrayContaining(['trouble', 'facingACrisis']));
    expect(search.hits.slice(0, both.length).every((hit) => hit.words.length === 2)).toBe(true);

    // In a line of several words, what the references say for the situation comes before a name one word met.
    expect(ids('сын разбился на машине')[0]).not.toBe('godsSon');
    expect(ids('сын разбился на машине')).toContain('godsSon');

    const unmatched = searchOccasions('похороны бабушки', RU, SEED_REFERENCES);
    expect([...unmatched.found]).toEqual(['похороны']);
  });

  it('meets a typed word only in its forms — not every word that begins with the same letters', () => {
    expect(ids('муж ушёл к другой')).not.toContain('courage');
    expect(ids('больнице')[0]).toBe('sick');
    // «рак» stands inside «Брак»: still found, as the index always found a part of a name, but after what the word itself found.
    const cancer = ids('рак');
    expect(cancer[0]).toBe('sick');
    expect(cancer.indexOf('marriage')).toBe(cancer.length - 1);
    // A word still being typed meets the words it begins; once a space follows it, only its forms —
    // the name holding the letters is kept last, found by no word.
    expect(searchOccasions('муж', RU, SEED_REFERENCES).hits.find((hit) => hit.id === 'courage')?.words).toEqual(['муж']);
    expect(searchOccasions('муж ', RU, SEED_REFERENCES).hits.find((hit) => hit.id === 'courage')?.words).toEqual([]);
  });

  it('puts a topic its name answers before one the common base points to', () => {
    const found = searchOccasions('смерть', RU, SEED_REFERENCES).hits;
    const byName = found.filter((hit) => hit.via === 'name').map((hit) => hit.id);
    expect(byName).toEqual(expect.arrayContaining(['death', 'copingWithDeath', 'facingDeath', 'deathPhysical', 'deathSpiritual']));
    expect(found.slice(0, byName.length).every((hit) => hit.via === 'name')).toBe(true);
  });

  it('still finds a name by any part of it, in any case and with «ё» as «е», as the index always did', () => {
    expect(ids('будущ')).toContain('afraidOfTheFuture');
    expect(ids('безнадеж')).toContain('hopelessness');
    expect(ids('УТРАТА')[0]).toBe('bereaved');
    expect(ids('ад')[0]).toBe('hell');
    expect(ids('стра')[0]).toMatch(/^afraid|^suffering$/);
    expect(ids('   ')).toEqual([]);
    expect(ids('после')).toEqual([]);
  });

  it('finds in the three languages', () => {
    expect(ids('лікарня', UK)[0]).toBe('sick');
    expect(ids('похорон', UK)[0]).toBe('bereaved');
    expect(ids('hospital', EN)[0]).toBe('sick');
    expect(ids('funeral', EN)[0]).toBe('bereaved');
    expect(ids('больница')[0]).toBe('sick');
  });

  it('puts what the pastor taught it before the common base, and remembers which of his references found it', () => {
    const taught: OccasionReference = { id: 'learned-1', words: ['паллиатив', 'хоспис'], topics: ['bereaved', 'facingDeath'], source: 'meaning' };
    const search = searchOccasions('паллиатив', RU, [taught, ...SEED_REFERENCES]);
    expect(search.hits.map((hit) => hit.id)).toEqual(['bereaved', 'facingDeath']);
    expect(search.hits[0]).toEqual({ id: 'bereaved', words: ['паллиатив'], via: 'meaning', references: ['learned-1'], fixed: false });
    // A reference outranks the base for the same word.
    const hospice = searchOccasions('хоспис', RU, [taught, ...SEED_REFERENCES]).hits;
    expect(hospice[0].id).toBe('bereaved');
    // «Перед лицом смерти» the base finds for «хоспис» too: taking it out of his reference would leave it standing — fixed.
    expect(hospice.find((hit) => hit.id === 'facingDeath')).toEqual(expect.objectContaining({ via: 'meaning', fixed: true }));
    expect(hospice[0].fixed).toBe(false);
  });

  it('keeps the line\'s own words an AI answer echoed, so the same line finds what it learned — never a name', () => {
    expect(wordsEchoing('паллиативная помощь бабушке Вале', ['паллиатив', 'уход', 'хоспис'])).toEqual(['паллиативная']);
    expect(wordsEchoing('Трагедия после аварии', ['трагедия', 'авария', 'горе'])).toEqual(['трагедия', 'аварии']);
    expect(wordsEchoing('сын в армии', ['война', 'служба'])).toEqual([]);
    // What it keeps finds the line again.
    const learned: OccasionReference = { id: 'r', words: ['паллиатив', ...wordsEchoing('паллиативная помощь', ['паллиатив'])], topics: ['facingDeath'], source: 'meaning' };
    expect(ids('паллиативная помощь', RU, [learned])).toEqual(['facingDeath']);
    expect(ids('паллиативная помощь', RU, [{ ...learned, words: ['паллиатив'] }])).toEqual([]);
  });

  it('finds the pastor\'s own topic by its name and by what points to it, and skips a topic he no longer has', () => {
    const own = { id: '6f1c2b4e-own', name: 'Похороны в общине' };
    expect(ids('похороны', [own, ...RU])[0]).toBe(own.id);
    const toOwn: OccasionReference = { id: 'r2', words: ['поминки'], topics: [own.id, 'gone-topic'], source: 'choice' };
    expect(ids('поминки', [own, ...RU], [toOwn])).toEqual([own.id]);
    expect(ids('поминки', RU, [toOwn])).toEqual([]);
  });

  it('ships a common base whose every situation has words in the three languages and points only to real topics', () => {
    expect(seed.entries.length).toBeGreaterThanOrEqual(40);
    for (const entry of seed.entries) {
      expect(entry.words.ru.length).toBeGreaterThan(0);
      expect(entry.words.uk.length).toBeGreaterThan(0);
      expect(entry.words.en.length).toBeGreaterThan(0);
      expect(entry.topics.length).toBeGreaterThan(0);
      expect(new Set(entry.topics).size).toBe(entry.topics.length);
      for (const id of entry.topics) expect(occasionById(id)).toBeDefined();
    }
  });
});
