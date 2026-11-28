import { isEngineOwned } from '../engineOwnedCollections';
import { getResourcePolicy } from '../protocol';
import { validateResourceDocument } from '../resourceSchemas';

/**
 * What the pastor's search of the word for the occasion learned (`occasionWords`) and his own topics
 * there (`occasionTopics`): written only through the engine, his alone.
 */
const stamps = { userId: 'owner', createdAt: '2026-11-28T00:00:00.000Z', updatedAt: '2026-11-28T00:00:00.000Z' };
const learned = (overrides: Record<string, unknown> = {}) => ({ ...stamps, words: ['похороны', 'погребение'], topics: ['bereaved', 'death'], source: 'meaning', ...overrides });
const topic = (overrides: Record<string, unknown> = {}) => ({ ...stamps, name: 'Похороны в общине', ...overrides });

describe('occasionWords — references the search learned', () => {
  it('is the engine\'s, its person writing the words, the topics and where they came from, and removing them', () => {
    expect(isEngineOwned('occasionWords')).toBe(true);
    const policy = getResourcePolicy('occasionWords');
    expect(policy.ownerField).toBe('userId');
    expect(policy.allowDelete).toBe(true);
    expect(policy.writableFields).toEqual(expect.arrayContaining(['words', 'topics', 'source']));
  });

  it('keeps words pointing to topics, from the AI\'s answer or the pastor\'s choice', () => {
    expect(() => validateResourceDocument('occasionWords', learned(), { kind: 'create' })).not.toThrow();
    expect(() => validateResourceDocument('occasionWords', learned({ source: 'choice', topics: ['6f1c2b4e-own'] }), { kind: 'create' })).not.toThrow();
    // An AI answer carries which line it answered — as an identity, not the line.
    expect(() => validateResourceDocument('occasionWords', learned({ asked: '1x2y3z4w5v' }), { kind: 'create' })).not.toThrow();
    expect(() => validateResourceDocument('occasionWords', learned({ asked: 'x'.repeat(41) }), { kind: 'create' })).toThrow();
  });

  it('keeps every kind of fact — an answer, a choice, a "not this one" — and refuses an unknown origin or a field it does not have', () => {
    expect(() => validateResourceDocument('occasionWords', learned({ words: [], topics: ['sick'], source: 'not', asked: 'x1' }), { kind: 'create' })).not.toThrow();
    expect(() => validateResourceDocument('occasionWords', learned({ words: [], topics: ['sick'], source: 'not', target: 'choice-1' }), { kind: 'create' })).not.toThrow();
    // Two devices taking out its last two topics meet on an empty list: an inert reference, not a refused change.
    expect(() => validateResourceDocument('occasionWords', learned({ topics: [] }), { kind: 'update' })).not.toThrow();
    expect(() => validateResourceDocument('occasionWords', learned({ source: 'seed' }), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('occasionWords', learned({ query: 'трагедия после аварии сына' }), { kind: 'create' })).toThrow('Unknown field in new document');
  });
});

describe('occasionTopics — the pastor\'s own topics', () => {
  it('is the engine\'s, its person naming and renaming it and removing it', () => {
    expect(isEngineOwned('occasionTopics')).toBe(true);
    const policy = getResourcePolicy('occasionTopics');
    expect(policy.ownerField).toBe('userId');
    expect(policy.allowDelete).toBe(true);
    expect(policy.writableFields).toEqual(expect.arrayContaining(['name']));
    expect(policy.writableFields).not.toContain('places');
  });

  it('keeps a named topic and refuses one without a name', () => {
    expect(() => validateResourceDocument('occasionTopics', topic(), { kind: 'create' })).not.toThrow();
    expect(() => validateResourceDocument('occasionTopics', topic({ name: '' }), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('occasionTopics', topic({ places: [] }), { kind: 'create' })).toThrow('Unknown field in new document');
  });
});
