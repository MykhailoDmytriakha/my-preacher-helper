import { OCCASIONS, occasionById } from '@/utils/wordForOccasion';
import { SEED_REFERENCES, lineIdentity, queryWords, searchOccasions, type OccasionReference, type SearchableTopic } from '@/utils/wordForOccasionSearch';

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

  it('suggests the funeral topics while typing the ambiguous prefix, and still finds the other title', () => {
    expect(ids('похо').slice(0, 3)).toEqual(['bereaved', 'copingWithDeath', 'death']);
    expect(ids('похо')).toContain('lust');
    expect(ids('похот')[0]).toBe('lust');
    expect(ids('похоть')[0]).toBe('lust');
  });

  it('keeps a complete exact topic name and a learned answer for the same words ahead of a partial suggestion', () => {
    const own = { id: 'own-exact', name: 'Похо' };
    expect(ids('похо', [own, ...RU])[0]).toBe(own.id);
    const chosen: OccasionReference = {
      id: 'learnt-exact', words: [], topics: ['trouble'], source: 'choice', asked: lineIdentity('похо'),
    };
    expect(ids('похо', RU, [chosen, ...SEED_REFERENCES])[0]).toBe('trouble');
  });

  it('keeps finished words, title prefixes and phrases in their usual order', () => {
    const unranked = SEED_REFERENCES.map(reference => ({ ...reference, preferredPrefixes: [] }));
    for (const typed of ['похо ', 'похороны', 'стра', 'похо и страх']) {
      expect(ids(typed)).toEqual(ids(typed, RU, unranked));
    }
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
    const taught: OccasionReference = { id: 'learned-1', words: [], topics: ['bereaved', 'facingDeath'], source: 'meaning', asked: lineIdentity('паллиатив') };
    const search = searchOccasions('паллиатив', RU, [taught, ...SEED_REFERENCES]);
    expect(search.hits.map((hit) => hit.id)).toEqual(['bereaved', 'facingDeath']);
    expect(search.hits[0]).toEqual({ id: 'bereaved', words: ['паллиатив'], via: 'meaning', references: ['learned-1'], fixed: false });
    // A reference outranks the base for the same word.
    const hospiceTaught: OccasionReference = { ...taught, id: 'learned-2', asked: lineIdentity('хоспис') };
    const hospice = searchOccasions('хоспис', RU, [hospiceTaught, ...SEED_REFERENCES]).hits;
    expect(hospice[0].id).toBe('bereaved');
    // «Перед лицом смерти» the base finds for «хоспис» too: taking it out of his reference would leave it standing — fixed.
    expect(hospice.find((hit) => hit.id === 'facingDeath')).toEqual(expect.objectContaining({ via: 'meaning', fixed: true }));
    expect(hospice[0].fixed).toBe(false);
  });

  it('lets what a line learned help that line only — a school answer never leads «умер ребёнок» (BUG-20261128-word-search-kept-answer-generic-word-floods)', () => {
    // An AI answer kept as answers were before 2026-11-28 — the model's words and the line's identity — and a choice
    // from the Bible window, the words of the line he chose «Давление окружения» for.
    const school: OccasionReference = {
      id: 'school', words: ['школа', 'учеба', 'ребенок', 'воспитание', 'образование'], source: 'meaning', asked: lineIdentity('ребёнок пошёл в школу'),
      topics: ['needingGuidance', 'honouringParents', 'priorities', 'christianConduct', 'peerPressure', 'wisdom'],
    };
    const choice: OccasionReference = { id: 'choice', words: ['ребенок', 'пошел', 'школу'], topics: ['peerPressure'], source: 'choice' };
    const learned = [school, choice, ...SEED_REFERENCES];
    const fromSchool = new Set([...school.topics, ...choice.topics]);
    for (const line of ['умер ребёнок ', 'мертворождённый ребёнок ', 'болеет ребёнок ', 'родился ребёнок ']) {
      expect({ line, school: ids(line, RU, learned).filter((id) => fromSchool.has(id)) }).toEqual({ line, school: [] });
    }
    // The line it was made for: the answer stands first.
    expect(new Set(ids('ребёнок пошёл в школу', RU, learned).slice(0, 6))).toEqual(new Set(school.topics));
    // The older answer holds its exact line only; the older choice, its line's «не» lost with its words, helps no line.
    expect(ids('Ребёнок пошёл в школу.', RU, learned)).not.toContain('needingGuidance');
    expect(ids('ребёнок пошёл в школу', RU, [choice])).toEqual([]);
  });

  it('keeps a learned fact to its exact line — a «не» or a sign that turns the meaning is another line (Codex acceptance, 2026-11-28)', () => {
    const died: OccasionReference = { id: 'a', words: [], topics: ['bereaved'], source: 'meaning', asked: lineIdentity('ребёнок умер') };
    expect(ids('ребёнок умер', RU, [died])).toEqual(['bereaved']);
    expect(ids('ребёнок не умер', RU, [died])).toEqual([]);
    const positive: OccasionReference = { id: 'h', words: [], topics: ['sick'], source: 'meaning', asked: lineIdentity('patient HIV+') };
    expect(ids('patient HIV-', EN, [positive])).toEqual([]);
    // A line with no word that searches still finds its answer.
    const ms: OccasionReference = { id: 'ms', words: [], topics: ['sick'], source: 'meaning', asked: lineIdentity('MS') };
    expect(ids('MS', EN, [ms])).toContain('sick');
    // A choice by its line too — a word still being typed is another line; an older choice, words only, helps none.
    const choice: OccasionReference = { id: 'c', words: [], topics: ['addiction'], source: 'choice', asked: lineIdentity('alcoholism') };
    expect(ids('alcoholism', EN, [choice])).toEqual(['addiction']);
    expect(ids('alcohol', EN, [choice])).not.toContain('addiction');
    expect(ids('alcoholism ', EN, [{ id: 'older', words: ['alcoholism'], topics: ['addiction'], source: 'choice' }])).toEqual([]);
  });

  it('finds the pastor\'s own topic by its name and by what points to it, and skips a topic he no longer has', () => {
    const own = { id: '6f1c2b4e-own', name: 'Похороны в общине' };
    expect(ids('похороны', [own, ...RU])[0]).toBe(own.id);
    const toOwn: OccasionReference = { id: 'r2', words: [], topics: [own.id, 'gone-topic'], source: 'choice', asked: lineIdentity('поминки') };
    expect(ids('поминки', [own, ...RU], [toOwn])).toEqual([own.id]);
    expect(ids('поминки', RU, [toOwn])).toEqual([]);
  });

  // The 60 synthetic search lines from the coverage pass on 2026-11-28.
  it.each([
    ["похороны", 'bereaved'],
    ["умер отец", 'bereaved'],
    ["умерла мама после долгой болезни", 'bereaved'],
    ["выкидыш", 'bereaved'],
    ["мертворождённый ребёнок", 'bereaved'],
    ["развод", 'divorce'],
    ["муж изменил", 'adultery'],
    ["рак", 'sick'],
    ["онкология", 'sick'],
    ["перед операцией", 'afraid'],
    ["инсульт у бабушки", 'sick'],
    ["деменция", 'sick'],
    ["хоспис", 'facingDeath'],
    ["паллиативная помощь", 'facingDeath'],
    ["депрессия", 'depressed'],
    ["панические атаки", 'anxious'],
    ["тревога", 'anxious'],
    ["бессонница", 'sleeplessness'],
    ["алкоголизм", 'addiction'],
    ["наркотики сын", 'addiction'],
    ["потерял работу", 'unemployed'],
    ["долги", 'worried'],
    ["банкротство", 'failure'],
    ["бесплодие", 'brokenHearted'],
    ["родился ребёнок", 'thankful'],
    ["свадьба", 'marriage'],
    ["годовщина свадьбы", 'thankful'],
    ["юбилей", 'thankful'],
    ["переезд в другую страну", 'leavingHome'],
    ["беженцы", 'leavingHome'],
    ["война", 'afraid'],
    ["сына забрали в армию", 'afraid'],
    ["тюрьма", 'crime'],
    ["суицид", 'suicide'],
    ["хочет покончить с собой", 'suicide'],
    ["одиночество", 'lonely'],
    ["старость", 'oldAge'],
    ["болеет ребёнок", 'sick'],
    ["авария", 'trouble'],
    ["пожар дом сгорел", 'disasterThreatens'],
    ["страх", 'afraid'],
    ["сомнения в вере", 'doubting'],
    ["подросток бунтует", 'honouringParents'],
    ["ссора в семье", 'beingResentful'],
    ["не может простить", 'forgiveness'],
    ["крещение", 'discipleship'],
    ["покаяние", 'repentance'],
    ["благодарность", 'thankful'],
    ["выпускной", 'needingGuidance'],
    ["экзамены", 'needingGuidance'],
    ["пенсия", 'oldAge'],
    ["насилие в семье", 'bullied'],
    ["аборт", 'abortion'],
    ["обида на церковь", 'beingResentful'],
    ["выгорание служителя", 'depressed'],
    ["зависть", 'envy'],
    ["гнев", 'anger'],
    ["гордость", 'pride'],
    ["искушение", 'tempted'],
    ["день рождения", 'thankful'],
  ])('shows a relevant topic in the first three for %s', (line, expected) => {
    expect(ids(line).slice(0, 3)).toContain(expected);
  });

  it.each([
    ['тревога', 'needingPeace'],
    ['бессонница', 'weary'],
    ['одиночество', 'needingComfort'],
    ['старость', 'weary'],
    ['покаяние', 'forgiveness'],
    ['благодарность', 'joy'],
    ['аборт', 'needingComfort'],
    ['обида на церковь', 'forgiveness'],
    ['зависть', 'contentment'],
    ['гнев', 'patience'],
    ['гордость', 'humility'],
    ['искушение', 'obedience'],
  ])('offers a related topic alongside the name for %s', (line, related) => {
    expect(ids(line)).toContain(related);
  });

  it.each([
    ['молодая семья потеряла ребёнка на позднем сроке и жена винит себя', 'bereaved'],
    ['муж ушёл к другой жена осталась с тремя детьми и без денег', 'divorce'],
    ['семья переезжает в другую страну и все боятся неизвестности', 'leavingHome'],
    ['служитель выгорел устал от людей и думает оставить служение', 'weary'],
    ['ребёнок родился', 'thankful'],
    ['она покончила с собой', 'suicide'],
  ])('leads with the situation in %s', (line, expected) => {
    expect(ids(line)[0]).toBe(expected);
  });

  it.each([
    ['покончить с долгами', 'suicide'],
    ['она покончила с этой привычкой', 'suicide'],
    ['покончить с работой и подумать о себе', 'suicide'],
    ['муж ушёл за покупками', 'divorce'],
    ['потеряла ключи рядом с коляской', 'bereaved'],
    ['жена купила игрушку на даче для ребёнка', 'bereaved'],
    ['дедушка не любит говорить о себе', 'suicide'],
    ['врач сказал что мама может уйти из жизни от рака', 'suicide'],
    ['молодая мама потеряла ребёнка в магазине', 'bereaved'],
    ['помощь в саду', 'facingDeath'],
    ['ребёнок не родился', 'joy'],
    ['помощь паллиативной службе', 'facingDeath'],
    ['он решил с долгами пора покончить. С собой взял документы', 'suicide'],
  ])('does not treat separate words as the situation in %s', (line, unrelated) => {
    expect(ids(line)).not.toContain(unrelated);
  });

  it('keeps an exact learned line above a base phrase and applies that choice only to its own line', () => {
    const line = 'паллиативная помощь';
    const taught: OccasionReference = {
      id: 'palliative-exact', words: [], topics: ['hope', 'facingDeath'], source: 'choice', asked: lineIdentity(line),
    };
    expect(ids(line, RU, [taught, ...SEED_REFERENCES]).slice(0, 2)).toEqual(['hope', 'facingDeath']);
    expect(ids('здесь нужна паллиативная помощь', RU, [taught, ...SEED_REFERENCES])[0]).toBe('facingDeath');
  });

  it('matches whole situations in Ukrainian and English', () => {
    expect(ids('паліативна допомога', UK)[0]).toBe('facingDeath');
    expect(ids('народилася дитина', UK)[0]).toBe('thankful');
    expect(ids('панічні атаки', UK)[0]).toBe('anxious');
    expect(ids('palliative care', EN)[0]).toBe('facingDeath');
    expect(ids('my husband left for another woman', EN)[0]).toBe('divorce');
    expect(ids('panic attacks', EN)[0]).toBe('anxious');
    expect(ids('someone wants to end their life', EN)[0]).toBe('suicide');
    expect(ids('I want to end this contract', EN)).not.toContain('suicide');
  });

  it.each([
    ['Someone threatened to end my life', EN, 'suicide'],
    ['my child aged four', EN, 'oldAge'],
    ['чоловік пішов до іншої лікарні', UK, 'divorce'],
  ] as const)('keeps ambiguous aliases out of an unrelated context in %s', (line, topics, unrelated) => {
    expect(ids(line, topics)).not.toContain(unrelated);
  });

  it.each([
    ['their baby was born stillborn', EN],
    ['their baby was born without a heartbeat', EN],
    ['they gave birth to a stillborn baby', EN],
    ['родился ребёнок без признаков жизни', RU],
    ['народилася дитина без ознак життя', UK],
  ] as const)('offers bereavement without birth congratulations for %s', (line, topics) => {
    const found = ids(line, topics);
    expect(found[0]).toBe('bereaved');
    expect(found).not.toContain('joy');
  });

  it('keeps results for two different events in separate sentences', () => {
    const found = ids('их ребёнок родился без признаков жизни. у другой семьи родился ребёнок');
    expect(found).toEqual(expect.arrayContaining(['bereaved', 'thankful', 'joy']));
  });

  it('ships a common base whose every situation has words in the three languages and points only to real topics', () => {
    expect(seed.entries.length).toBeGreaterThanOrEqual(40);
    for (const entry of seed.entries) {
      expect(entry.words.ru.length).toBeGreaterThan(0);
      expect(entry.words.uk.length).toBeGreaterThan(0);
      expect(entry.words.en.length).toBeGreaterThan(0);
      expect(entry.topics.length).toBeGreaterThan(0);
      if (entry.excludedBy) expect(seed.matchExclusions).toHaveProperty(entry.excludedBy);
      if ('preferredPrefixes' in entry) {
        const words = [...entry.words.ru, ...entry.words.uk, ...entry.words.en];
        for (const prefix of entry.preferredPrefixes ?? []) {
          expect(words.some(word => word !== prefix && word.startsWith(prefix))).toBe(true);
        }
      }
      expect(new Set(entry.topics).size).toBe(entry.topics.length);
      for (const id of entry.topics) expect(occasionById(id)).toBeDefined();
    }
  });
});
