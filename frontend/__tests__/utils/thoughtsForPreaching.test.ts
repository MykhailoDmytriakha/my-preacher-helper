import { preachableThoughts, thoughtsForPreaching } from '@/utils/thoughtsForPreaching';

import type { Sermon, Thought } from '@/models/models';

const thought = (id: string, over: Partial<Thought> = {}): Thought => ({ id, text: `words of ${id}`, tags: [], date: '2026-12-15', ...over });
const sermon = {
  outline: {
    introduction: [{ id: 'welcome', text: 'Welcome' }],
    main: [
      { id: 'old', text: 'The Old Testament', subPoints: [{ id: 'law', text: 'The Law', position: 1000 }, { id: 'empty', text: 'Prophets', position: 3000 }] },
      { id: 'new', text: 'The New Testament' },
    ],
    conclusion: [],
  },
  thoughts: [
    thought('new-1', { outlinePointId: 'new' }), thought('old-after', { outlinePointId: 'old', position: 2000 }),
    thought('law-2', { outlinePointId: 'old', subPointId: 'law' }), thought('law-1', { outlinePointId: 'old', subPointId: 'law' }),
    thought('main-loose'), thought('closing'), thought('undecided'),
  ],
  thoughtsBySection: { introduction: [], main: ['main-loose', 'new-1', 'law-1', 'law-2', 'old-after'], conclusion: ['closing'], ambiguous: ['undecided'] },
} as unknown as Sermon;

const ids = (part: ReturnType<typeof thoughtsForPreaching>['main']) => part.points.map(({ point, entries }) => [
  point.text, entries.map((entry) => entry.type === 'item' ? entry.item.id : [entry.subPoint.text, entry.items.map(({ id }) => id)]),
]);

describe('the sermon laid out as its thoughts', () => {
  it('keeps the order of the outline, with sub-points among the point\'s own thoughts', () => {
    expect(ids(thoughtsForPreaching(sermon).main)).toEqual([
      ['The Old Testament', [['The Law', ['law-1', 'law-2']], 'old-after', ['Prophets', []]]],
      ['The New Testament', ['new-1']],
    ]);
  });

  it('keeps a point without thoughts, and closes a part with the thoughts that stand on none of its points', () => {
    const parts = thoughtsForPreaching(sermon);
    expect(ids(parts.introduction)).toEqual([['Welcome', []]]);
    expect(parts.main.loose.map(({ id }) => id)).toEqual(['main-loose']);
    expect(parts.conclusion).toEqual({ points: [], loose: [expect.objectContaining({ id: 'closing' })] });
  });

  it('shows every thought once, and counts apart those under consideration', () => {
    const parts = thoughtsForPreaching(sermon);
    const shown = Object.values(parts).flatMap((part) => [
      ...part.points.flatMap(({ entries }) => entries.flatMap((entry) => entry.type === 'item' ? [entry.item.id] : entry.items.map(({ id }) => id))),
      ...part.loose.map(({ id }) => id),
    ]);
    expect([...shown].sort()).toEqual(['closing', 'law-1', 'law-2', 'main-loose', 'new-1', 'old-after']);
    expect(preachableThoughts(sermon)).toEqual({ shown: 6, leftOut: 1 });
    expect(preachableThoughts({ thoughts: [], outline: undefined } as unknown as Sermon)).toEqual({ shown: 0, leftOut: 0 });
  });
});
