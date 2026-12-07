import { z } from 'zod';

import { copyJsonValue } from '../jsonValue';
import { json, snapshotSchema } from '../transport.client';

import type { Json } from '../types';

// BUG-20261206-engine-checkpoint-validates-whole-record-on-every-save. The schema for «any JSON value» was a
// recursive union that tried six branches at every node of a document. It is now one structural copy; this file
// holds the old schema as the oracle and proves that the new one accepts, refuses and returns the same.
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const oracle: z.ZodType<Json> = z.lazy(() => z.union([z.null(), z.boolean(), z.number().finite(), z.string(), z.array(oracle), z.record(oracle)]));

class Stamp { constructor(public label: string, public at: number) {} }
const inherited = () => Object.assign(Object.create({ fromPrototype: 'read too' }) as Record<string, unknown>, { own: 1 });
const sparse = () => { const list: unknown[] = [1, 2, 3]; delete list[1]; return list; };
const withExtras = () => Object.assign([1, 'two'], { extra: 'dropped' });
const protoKey = () => JSON.parse('{"__proto__": {"polluted": true}, "kept": 1}') as unknown;
const badProtoKey = () => { const value = JSON.parse('{"__proto__": 1, "kept": 1}') as Record<string, unknown>; Object.defineProperty(value, '__proto__', { value: () => 1, enumerable: true }); return value; };
const thenable = () => ({ then: () => undefined, catch: () => undefined, words: 'a promise by shape' });
const halfThenable = () => ({ then: 'only a word', catch: 'only a word' });
const withIterator = (items: unknown[], yields: unknown[]) => Object.assign(items, { [Symbol.iterator]: () => yields[Symbol.iterator]() });
const nested = (levels: number) => { let value: unknown = 1; for (let level = 0; level < levels; level += 1) value = level % 2 ? [value] : { inner: value }; return value; };
const cyclic = () => { const value: Record<string, unknown> = { name: 'loop' }; value.self = value; return value; };

/** Hand-picked values at every edge the two implementations could disagree on. Each is built fresh. */
const edges: Array<[string, () => unknown]> = [
  ['null', () => null], ['undefined', () => undefined], ['true', () => true], ['false', () => false],
  ['zero', () => 0], ['minus zero', () => -0], ['a fraction', () => 1.5], ['a large integer', () => Number.MAX_SAFE_INTEGER],
  ['NaN', () => NaN], ['Infinity', () => Infinity], ['minus Infinity', () => -Infinity],
  ['an empty string', () => ''], ['words', () => 'Благодать'], ['a bigint', () => BigInt(1)], ['a symbol', () => Symbol('s')],
  ['a function', () => () => 1], ['an empty array', () => []], ['an empty record', () => ({})],
  ['a nested document', () => ({ title: 'Sermon', thoughts: [{ id: 'a', tags: ['main'], position: 1000, isLocked: false, note: null }], outline: { main: [{ id: 'p', subPoints: [] }] } })],
  ['an undefined field', () => ({ kept: 1, missing: undefined })], ['an undefined item', () => [1, undefined, 3]],
  ['a sparse array', sparse], ['an array with extra properties', withExtras], ['a NaN deep inside', () => ({ a: [{ b: NaN }] })],
  ['a Date', () => new Date(0)], ['a Date inside', () => ({ at: new Date(0) })], ['a Map', () => new Map([['a', 1]])], ['a Set', () => new Set([1])],
  ['a class instance', () => new Stamp('seen', 1)], ['a class instance inside', () => ({ stamp: new Stamp('seen', 1) })],
  ['an error object', () => new Error('words')], ['a regular expression', () => /a/], ['typed bytes', () => new Uint8Array([1, 2])],
  ['an inherited enumerable property', inherited], ['an object without a prototype', () => Object.assign(Object.create(null) as Record<string, unknown>, { a: 1 })],
  ['a __proto__ key from JSON', protoKey], ['a __proto__ key that is no JSON value', badProtoKey],
  ['a promise by shape', thenable], ['a record with then and catch as words', halfThenable], ['a real promise', () => Promise.resolve(1)],
  ['boxed primitives', () => [new String('s'), new Number(1), new Boolean(true)]],
  ['a frozen record', () => Object.freeze({ a: Object.freeze([1, 2]) })], ['a symbol key', () => ({ [Symbol('hidden')]: 1, shown: 2 })],
  ['a non-enumerable property', () => Object.defineProperty({ shown: 1 }, 'hidden', { value: NaN, enumerable: false })],
  ['a getter', () => Object.defineProperty({}, 'computed', { get: () => 7, enumerable: true })],
  ['numeric keys', () => ({ 2: 'b', 1: 'a', z: 'c' })],
  ['an array whose iterator yields other items', () => withIterator(['index'], ['iterator'])],
  ['an array whose iterator yields undefined', () => withIterator(['index'], [undefined])],
  ['an array of undefined whose iterator yields words', () => withIterator([undefined], ['words'])],
  ['two hundred levels of nesting', () => nested(200)],
];

/** A small seeded generator: mostly documents, with a non-JSON leaf now and then. */
function generator(seed: number) {
  let state = seed;
  const next = () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
  const leaf = (): unknown => {
    const kind = Math.floor(next() * 14);
    return [null, true, false, 0, -0, 12.5, 'word', '', Math.floor(next() * 1000), `id-${Math.floor(next() * 50)}`,
      undefined, NaN, new Date(0), Infinity][kind];
  };
  const value = (depth: number): unknown => {
    const roll = next();
    if (depth > 4 || roll < 0.3) return leaf();
    const size = Math.floor(next() * 5);
    if (roll < 0.6) return Array.from({ length: size }, () => value(depth + 1));
    return Object.fromEntries(Array.from({ length: size }, (_, index) => [`k${Math.floor(next() * 9)}-${index}`, value(depth + 1)]));
  };
  return () => value(0);
}

/** Order of keys and the sign of zero are part of what a schema returns. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return Object.is(a, b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.keys(a), right = Object.keys(b);
  return left.length === right.length && left.every((key, index) => key === right[index]
    && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
    && Object.getPrototypeOf(a) === Object.getPrototypeOf(b);
}

function sharesAnObject(output: unknown, input: unknown): boolean {
  const inputs = new Set<unknown>();
  const collect = (value: unknown) => { if (typeof value === 'object' && value !== null && !inputs.has(value)) { inputs.add(value); for (const key in value) collect((value as Record<string, unknown>)[key]); } };
  const shared = (value: unknown): boolean => typeof value === 'object' && value !== null
    && (inputs.has(value) || Object.values(value).some(shared));
  collect(input);
  return shared(output);
}

const answer = (schema: z.ZodTypeAny, value: unknown): { ok: boolean; data?: unknown; threw?: string } => {
  try { const result = schema.safeParse(value); return result.success ? { ok: true, data: result.data } : { ok: false }; }
  catch (error) { return { ok: false, threw: (error as Error).constructor.name }; }
};

describe('the schema for any JSON value', () => {
  it.each(edges)('answers %s as the recursive union did', (_name, build) => {
    const before = answer(oracle, build()), after = answer(json, build());
    expect(after.ok).toBe(before.ok);
    expect(after.threw).toBe(before.threw);
    if (before.ok) expect(same(after.data, before.data)).toBe(true);
  });

  it('refuses a value that refers to itself, where the union ran out of stack', () => {
    expect(answer(oracle, cyclic())).toMatchObject({ ok: false, threw: 'RangeError' });
    expect(answer(json, cyclic())).toMatchObject({ ok: false, threw: 'RangeError' });
  });

  it('answers four thousand generated values as the recursive union did', () => {
    const next = generator(20261207);
    let accepted = 0, refused = 0;
    for (let round = 0; round < 4000; round += 1) {
      const value = next();
      const before = answer(oracle, value), after = answer(json, value);
      if (after.ok !== before.ok || (before.ok && !same(after.data, before.data))) {
        throw new Error(`The two schemas disagree on ${JSON.stringify(value)}`);
      }
      if (before.ok) accepted += 1; else refused += 1;
    }
    // The generator must exercise both answers, or the comparison proves nothing.
    expect(accepted).toBeGreaterThan(500);
    expect(refused).toBeGreaterThan(500);
  });

  it('returns a copy that shares no object with what it was given', () => {
    const given = { title: 'Sermon', thoughts: [{ id: 'a', tags: ['main'] }], outline: { main: [{ id: 'p', subPoints: [] }] } };
    const copied = json.parse(given);
    expect(copied).toEqual(given);
    expect(sharesAnObject(copied, given)).toBe(false);
    expect(sharesAnObject(oracle.parse(given), given)).toBe(false);
  });

  it('keeps its place inside the schemas built on it', () => {
    const field = z.object({ exists: z.boolean(), value: json.optional() }), was = z.object({ exists: z.boolean(), value: oracle.optional() });
    for (const value of [{ exists: false }, { exists: true, value: null }, { exists: true, value: { a: [1] } }, { exists: true, value: undefined }, { exists: true, value: NaN }]) {
      expect(answer(field, value)).toEqual(answer(was, value));
    }
    const resource = { collection: 'sermons', id: 'sermon' };
    const metadata = { protocol: 1, generation: 'g', revision: 1, deleted: false };
    expect(snapshotSchema.safeParse({ resource, value: { title: 'Sermon', thoughts: [] }, metadata }).success).toBe(true);
    expect(snapshotSchema.safeParse({ resource, value: { title: 'Sermon', at: new Date(0) }, metadata }).success).toBe(false);
    expect(snapshotSchema.safeParse({ resource, value: null, metadata: { ...metadata, deleted: true } }).success).toBe(true);
  });

  it('fails and succeeds alike inside a record, an array, an object and a union', () => {
    const shapes = (value: z.ZodType<Json>) => [
      z.record(value), z.array(value), z.object({ kept: z.string(), value }), z.object({ value }).strict(),
      z.union([z.string(), z.record(value)]), z.union([z.record(value), z.array(value), z.number()]),
      z.record(value).nullable(), z.array(z.object({ value: value.optional() })),
      z.record(value).refine(record => Object.keys(record).length < 3, 'too many'),
      z.object({ value }).transform(({ value: inner }) => ({ wrapped: inner })),
    ];
    const inputs: unknown[] = [{ a: 1 }, { a: NaN }, { a: { b: [1, undefined] } }, [1, 'two'], [1, new Date(0)], { kept: 'k', value: { a: 1 } },
      { kept: 'k' }, { kept: 'k', value: undefined }, { value: null }, { value: 1, extra: 2 }, 'words', 5, null, undefined,
      [{ value: 1 }, {}], [{ value: NaN }], { a: 1, b: 2, c: 3 }, { a: 1, b: () => 1 }];
    const now = shapes(json), was = shapes(oracle);
    for (const [index, schema] of now.entries()) for (const input of inputs) {
      const before = answer(was[index], input), after = answer(schema, input);
      if (after.ok !== before.ok || (before.ok && !same(after.data, before.data))) {
        throw new Error(`Shape ${index} disagrees on ${JSON.stringify(input) ?? String(input)}`);
      }
    }
  });

  it('reports an infinite number without stopping the checks around it, as the number check did', () => {
    const snapshot = (value: z.ZodType<Json>) => z.object({ value: z.record(value).nullable(), deleted: z.boolean() })
      .refine(document => document.deleted === (document.value === null), 'Inconsistent deletion metadata');
    const issues = (schema: z.ZodTypeAny, input: unknown) => {
      const result = schema.safeParse(input);
      return result.success ? [] : result.error.issues.map(issue => `${issue.code} at ${issue.path.join('.')}: ${issue.message}`).sort();
    };
    const input = { value: { a: { nested: Infinity } }, deleted: true };
    expect(issues(snapshot(json), input)).toEqual(issues(snapshot(oracle), input));
    expect(issues(snapshot(json), input)).toEqual(['custom at : Inconsistent deletion metadata', 'not_finite at value.a.nested: Number must be finite']);
    // Anything else that is no JSON value stops the parse where it stands, and names the place.
    expect(issues(snapshot(json), { value: { a: [{ b: undefined }] }, deleted: true })).toEqual(['custom at value.a.0.b: Not a JSON value']);
    expect(issues(snapshot(oracle), { value: { a: [{ b: undefined }] }, deleted: true })).toHaveLength(1);
  });

  it('tells where a value is no JSON, and keeps each place it told', () => {
    const copyOf = (value: unknown) => {
      const heard: Array<[Array<string | number>, boolean]> = [];
      const copied = copyJsonValue(value, (path, infiniteNumber) => heard.push([path, infiniteNumber]));
      return { copied, heard: heard.map(([path, infinite]) => `${path.join('.') || 'the value itself'}${infinite ? ' is infinite' : ' is no JSON'}`) };
    };
    expect(copyOf({ a: [1, 'two', null, false] })).toEqual({ copied: { a: [1, 'two', null, false] }, heard: [] });
    expect(copyOf(null)).toEqual({ copied: null, heard: [] });
    expect(copyOf(undefined)).toEqual({ copied: undefined, heard: ['the value itself is no JSON'] });
    expect(copyOf({ a: [1, undefined] })).toEqual({ copied: undefined, heard: ['a.1 is no JSON'] });
    // An infinite number is told and kept; the first other thing ends the copy, and what follows it is not read.
    expect(copyOf({ a: [Infinity, { b: -Infinity }], c: new Date(0), d: NaN }))
      .toEqual({ copied: undefined, heard: ['a.0 is infinite', 'a.1.b is infinite', 'c is no JSON'] });
    expect(copyOf([Infinity])).toEqual({ copied: [Infinity], heard: ['0 is infinite'] });
  });
});
