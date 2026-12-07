import type { Json } from './types';

/** Hears where a value is no JSON: the path from the root (the caller's own copy), and whether it is an infinite number. */
export type JsonRefusal = (path: (string | number)[], infiniteNumber: boolean) => void;

const NOT_JSON = new Error('Not a JSON value');

/**
 * What zod calls a plain object: an object that is not an array, a promise, a Map, a Set or a Date.
 * Any other instance is read as a record of its enumerable properties, as the schema this replaces did.
 */
function isRecord(value: object): value is Record<string, unknown> {
  const thenable = value as { then?: unknown; catch?: unknown };
  return !(thenable.then && typeof thenable.then === 'function' && thenable.catch && typeof thenable.catch === 'function')
    && !(value instanceof Map) && !(value instanceof Set) && !(value instanceof Date);
}

function copy(value: unknown, path: (string | number)[], refuse: JsonRefusal): Json {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (Number.isNaN(value)) { refuse([...path], false); throw NOT_JSON; }
    // The number check of the old schema reported an infinite number and went on, so the checks around it still ran.
    if (!Number.isFinite(value)) refuse([...path], true);
    return value;
  }
  if (typeof value !== 'object') { refuse([...path], false); throw NOT_JSON; }
  if (Array.isArray(value)) {
    // Read through the iterator, as a spread does: a hole comes out as undefined, which is no JSON value.
    const source = [...value] as unknown[];
    const items = new Array<Json>(source.length);
    for (let index = 0; index < source.length; index += 1) {
      path.push(index);
      items[index] = copy(source[index], path, refuse);
      path.pop();
    }
    return items;
  }
  if (!isRecord(value)) { refuse([...path], false); throw NOT_JSON; }
  const fields: Record<string, Json> = {};
  // Inherited enumerable properties are read too, and a `__proto__` key is checked and then left out.
  for (const key in value) {
    path.push(key);
    const field = copy(value[key], path, refuse);
    path.pop();
    if (key !== '__proto__') fields[key] = field;
  }
  return fields;
}

/**
 * A fresh structural copy of a JSON value: null, a boolean, a finite number, a string, an array of JSON values
 * or a record of them. Every place where the value is something else is told to `refuse`, and a value is JSON
 * only if `refuse` was never called. The first such place ends the copy with `undefined`, except an infinite
 * number: it is reported, kept, and the copy goes on, because the number check of the schema this replaces did
 * the same and so let the checks around the value finish. A caller that ignores `refuse` would take an infinite
 * number for JSON, which is why the callback is not optional.
 *
 * It accepts, refuses and returns what the recursive zod schema it replaces did
 * (`z.lazy(() => z.union([null, boolean, finite number, string, array, record]))`) for every value made of data.
 * That schema tried six union branches at every node of a document, on every local save of every edit, and was
 * most of the pause after a drop (BUG-20261206-engine-checkpoint-validates-whole-record-on-every-save).
 * Known differences, none reachable with data: nesting some thousands of levels deep exhausted the old schema's
 * stack and does not exhaust this one (the server refuses nesting over 64, `validateJson` in protocol.ts);
 * an object that refers to itself or throws from a getter, placed after a value that is no JSON, used to throw
 * and is now refused; the old error listed the failed union branches, this one names the place.
 */
export function copyJsonValue(value: unknown, refuse: JsonRefusal): Json | undefined {
  try { return copy(value, [], refuse); } catch (error) {
    if (error === NOT_JSON) return undefined;
    throw error;
  }
}
