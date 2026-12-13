/** @jest-environment node */
import { recordRecentSeries, seriesChangedSince } from '@/data-engine/recentSeries.server';
import { planFeedWrites } from '@/data-engine/serverFeed';

import type { DocumentData } from '@/data-engine/types';

describe('recent series in a catalog check', () => {
  const owner = 'owner';
  it('covers the complete interval or declines it, including bulk changes and eviction', () => {
    let head: DocumentData | undefined;
    const history: string[] = [];
    for (let n = 0; n < 70; n++) {
      const ids = n % 7 === 0 ? ['first', 'second', 'third'] : ['series-' + ((n * 7) % 13)];
      const recentSeries = recordRecentSeries(owner, history.length, head, ids);
      history.push(...ids);
      head = { recentSeries };
      for (let after = 0; after < history.length; after++) {
        const distinct = new Set(history.slice(after));
        const actual = seriesChangedSince(owner, after, history.length, recentSeries);
        if (distinct.size > 8) expect(actual).toBeUndefined();
        else expect(actual?.sort()).toEqual([...distinct].sort());

        // A fully read source consumes no extra read, but must not cover anyone else.
        const remaining = seriesChangedSince(owner, after, history.length, recentSeries, new Set(['first']));
        distinct.delete('first');
        if (distinct.size > 8) expect(remaining).toBeUndefined();
        else expect(remaining?.sort()).toEqual([...distinct].sort());
      }
    }
  });

  it('starts a new interval after an old writer or an unreadable summary', () => {
    const valid = recordRecentSeries(owner, 9, undefined, ['a', 'b']);
    for (const recentSeries of [undefined, null, { ...valid, digest: 'unknown' },
      { ...valid, floor: 0 }, { ...valid, changes: valid.changes.slice(-1) },
      { ...valid, changes: [...valid.changes].reverse() }, { ...valid, changes: [{ id: '../bad', version: 11 }] },
      recordRecentSeries('other', 9, undefined, ['a', 'b']), recordRecentSeries(owner, 8, undefined, ['a', 'b'])]) {
      expect(seriesChangedSince(owner, 9, 11, recentSeries)).toBeUndefined();
      const fresh = recordRecentSeries(owner, 11, recentSeries === undefined ? undefined : { recentSeries }, ['c']);
      expect(seriesChangedSince(owner, 9, 12, fresh)).toBeUndefined();
      expect(seriesChangedSince(owner, 11, 12, fresh)).toEqual(['c']);
    }
  });

  it('uses the existing series head and leaves unrelated feeds and pointers unchanged', () => {
    const changes = ['series', 'groups'].map(collection => ({ resource: { collection, id: 'a' }, value: null, metadata: null }));
    const writes = planFeedWrites(owner, 'op', changes, new Map([['series', undefined], ['groups', undefined]]));
    expect(writes).toHaveLength(4);
    const updated = writes.filter(write => write.value.recentSeries);
    expect(updated).toHaveLength(1);
    expect(updated[0].value.collection).toBe('series');
    expect(updated[0].path).toHaveLength(2);
  });
});
