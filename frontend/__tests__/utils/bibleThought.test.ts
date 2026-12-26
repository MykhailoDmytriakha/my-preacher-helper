import { isThoughtPart, partsThatHold, placesOfThought, thoughtOf, versesMeant, type ThoughtPart } from '@/utils/bibleThought';

const first: ThoughtPart = { kind: 'answer', thought: 'Бог любит людей.', ideas: [{ name: 'Любовь', words: ['любовь', 'милость'] }], sets: [['бог', 'любовь']], shades: [{ says: 'Сын', places: ['John 3:16'] }] };

it('a question answered before questions were told apart is asked anew; another phrase keeps what it has', () => {
  const now: ThoughtPart = { ...first, about: 'сион' };
  expect(partsThatHold('что такое сион', [first])).toEqual([]);
  expect(partsThatHold('что такое сион', [first, now])).toEqual([now]);
  expect(partsThatHold('помиловал господь', [first])).toEqual([first]);
});

describe('thoughtOf', () => {
  it('has nothing to tell before an answer', () => {
    expect(thoughtOf([])).toBeNull();
    expect(thoughtOf([{ kind: 'judged', yes: ['John 3:16'], no: [] }])).toBeNull();
  });

  it('a later answer joins what was there and takes nothing away', () => {
    const known = thoughtOf([first, { kind: 'answer', thought: 'Иначе.', ideas: [{ name: 'любовь', words: ['милость', 'щедрота'] }, { name: 'Дар', words: ['отдать'] }], sets: [['любовь', 'бог'], ['отдать', 'сын']], shades: [{ says: 'Сын', places: ['John 3:16', 'Romans 8:32'] }, { says: 'Повтор', places: ['John 3:16'] }] }]);
    expect(known).toMatchObject({
      thought: 'Бог любит людей.', answers: 2, sets: [['бог', 'любовь'], ['отдать', 'сын']], shades: [{ says: 'Сын', places: ['John 3:16', 'Romans 8:32'] }],
      ideas: [{ name: 'Любовь', words: [{ word: 'любовь' }, { word: 'милость' }, { word: 'щедрота' }] }, { name: 'Дар' }],
    });
    expect(placesOfThought(known!)).toEqual(['John 3:16', 'Romans 8:32']);
  });

  it('his own word stands first; a word is put out and brought back; a later answer does not bring back what he put out', () => {
    const word = (word: string, is: 'own' | 'out' | 'in'): ThoughtPart => ({ kind: 'word', idea: 'Любовь', word, is });
    expect(thoughtOf([first, word('жалость', 'own'), word('милость', 'out')])!.ideas[0].words).toEqual([{ word: 'жалость', own: true, out: false }, { word: 'любовь', own: false, out: false }, { word: 'милость', own: false, out: true }]);
    // The model naming it too, later, does not make it less his.
    expect(thoughtOf([first, word('жалость', 'own'), { ...first, ideas: [{ name: 'Любовь', words: ['жалость'] }] }])!.ideas[0].words[0]).toEqual({ word: 'жалость', own: true, out: false });
    expect(thoughtOf([first, word('милость', 'out'), first])!.ideas[0].words[1].out).toBe(true);
    expect(thoughtOf([first, word('милость', 'out'), word('милость', 'in')])!.ideas[0].words[1].out).toBe(false);
  });

  it('keeps what was judged', () => {
    expect([...thoughtOf([first, { kind: 'judged', yes: ['Hosea 3:1'], no: ['Luke 10:27'] }])!.judged]).toEqual([['Luke 10:27', false], ['Hosea 3:1', true]]);
  });
});

it.each([null, {}, { kind: 'judged', yes: 'John 3:16', no: [] }, { kind: 'word', idea: 'а', word: 'б', is: 'other' }, { ...first, sets: ['бог'] }, { ...first, meantTo: 2.5 }, { ...first, ideas: [{ name: 'а', of: 1, words: [] }] }])('takes %j for no part', (value) => {
  expect(isThoughtPart(value)).toBe(false);
});

it('a passage meant is told verse by verse, and never past six', () => {
  expect(versesMeant({ meant: 'Isaiah 56:3', meantTo: 5 })).toEqual(['Isaiah 56:3', 'Isaiah 56:4', 'Isaiah 56:5']);
  expect(versesMeant({ meant: 'John 3:16', meantTo: 9e9 })).toHaveLength(6);
  expect(versesMeant({ meant: 'John 3:16' })).toEqual(['John 3:16']);
  expect(versesMeant({})).toEqual([]);
});
