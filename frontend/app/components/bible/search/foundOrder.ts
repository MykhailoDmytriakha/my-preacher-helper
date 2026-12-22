import { deviceChoice } from '@/utils/deviceChoice';

/**
 * The order of the verses found by words of a verse, the person's choice on this device (the owner, 2026-12-20: «нужен вариант по
 * порядку как в Библии, по книгам, или по смыслу»): `meaning` — the nearest to the verse the words came from first, `books` — as
 * the Bible goes.
 */
export type FoundOrder = 'meaning' | 'books';
type Choice = { by: FoundOrder };

const parse = (raw: string | null): Choice => {
  try {
    return { by: (JSON.parse(raw ?? '{}') as Partial<Choice>).by === 'books' ? 'books' : 'meaning' };
  } catch {
    return { by: 'meaning' };
  }
};

export const foundOrder = deviceChoice<Choice>({ key: 'bible:found-words-order', parse, fallback: { by: 'meaning' } });
