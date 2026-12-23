import { documentScreenHref } from '@/utils/documentScreenHref';

import { isEngineOwned } from '../engineOwnedCollections';
import { getResourcePolicy } from '../protocol';
import { validateResourceDocument } from '../resourceSchemas';

/** A person's own close word beside a word of a verse (`bibleOwnWords`): written only through the engine, his alone. */
const own = (overrides: Record<string, unknown> = {}) => ({
  userId: 'owner', bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', word: 'рвение', createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', ...overrides,
});

describe('bibleOwnWords — the close words a person writes', () => {
  it('is the engine\'s, its person making and removing it', () => {
    expect(isEngineOwned('bibleOwnWords')).toBe(true);
    const policy = getResourcePolicy('bibleOwnWords');
    expect({ owner: policy.ownerField, removes: policy.allowDelete }).toEqual({ owner: 'userId', removes: true });
    expect(policy.writableFields).toEqual(['bible', 'verse', 'term', 'word', 'removedKey', 'afterRemovals', 'actedAt', 'createdAt', 'updatedAt']);
  });

  it('says the Bible, the verse, the word there and the word beside it, and nothing else', () => {
    expect(() => validateResourceDocument('bibleOwnWords', own(), { kind: 'create' })).not.toThrow();
    expect(() => validateResourceDocument('bibleOwnWords', own({ word: '' }), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('bibleOwnWords', own({ word: 'р'.repeat(41) }), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('bibleOwnWords', own({ note: 'x' }), { kind: 'create' })).toThrow('Unknown field in new document');
  });

  it('admits a removal without the private word and rejects contradictory or uncalibrated records', () => {
    const removedKey = '6d787241-1798-55df-8d41-2c46269f5501';
    const { word, ...place } = own();
    const check = (data: Parameters<typeof validateResourceDocument>[1]) => () => validateResourceDocument('bibleOwnWords', data, { kind: 'create' });
    expect(check({ ...place, removedKey })).not.toThrow();
    expect(check({ ...place, word, removedKey })).toThrow();
    expect(check(place)).toThrow();
    expect(check(own({ actedAt: { earliestMs: 123, latestMs: 12 } }))).toThrow();
  });

  it('sends the person to its verse when a write of it needs him', () => {
    const resource = { collection: 'bibleOwnWords', id: 'w' };
    expect(documentScreenHref(resource, own())).toBe('/bible?book=revelation&at=3%3A19&to=19&tr=rst&read=rst');
    expect(documentScreenHref(resource, null)).toBe('/bible');
  });
});
