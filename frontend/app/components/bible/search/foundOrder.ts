import { deviceChoice } from '@/utils/deviceChoice';

/**
 * The order of the found verses beside the text, the person's choice on this device (the owner, 2026-12-20: «нужен вариант по
 * порядку как в Библии, по книгам, или по смыслу»): `books` — as the Bible goes; `meaning` — the nearest first: to the verse, when
 * its words are searched, and for a line as its window lists them, under the same headings (the owner, 2026-12-28).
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
