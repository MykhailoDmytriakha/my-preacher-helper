import type { DocumentData, FieldValue, Json } from './types';

export const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
export const object = (value: unknown): value is DocumentData => value !== null
  && typeof value === 'object' && !Array.isArray(value);

export function commandFingerprint(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(commandFingerprint).join(',')}]`;
  if (object(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${commandFingerprint(value[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'undefined';
}

export function equalValues(a: unknown, b: unknown): boolean {
  return commandFingerprint(a) === commandFingerprint(b);
}

export function readField(data: DocumentData, path: readonly string[]): FieldValue {
  let current: Json = data;
  for (const key of path) {
    if (!object(current) || !own(current, key)) return { exists: false };
    current = current[key];
  }
  return { exists: true, value: current };
}

/** Set only the selected leaf. Clearing an absent value never creates a parent object. */
export function writeField(data: DocumentData, [key, ...path]: readonly string[], field: FieldValue): DocumentData {
  if (!path.length) {
    const next = { ...data };
    if (field.exists) next[key] = field.value!;
    else delete next[key];
    return next;
  }
  const child = data[key];
  if (!field.exists && !object(child)) return data;
  return { ...data, [key]: writeField(object(child) ? child : {}, path, field) };
}

export function restoreStoredField(document: DocumentData, saved: DocumentData, path: readonly string[]): DocumentData {
  const stored = readField(saved, path);
  let result = writeField(document, path, stored);
  if (stored.exists || !readField(document, path).exists) return result;
  // Only remove a container made empty by clearing this field when there is no saved container.
  for (let length = path.length - 1; length > 0; length -= 1) {
    const parent = path.slice(0, length);
    const { value } = readField(result, parent);
    if (!object(value) || Object.keys(value).length || readField(saved, parent).exists) break;
    result = writeField(result, parent, { exists: false });
  }
  return result;
}

type Edit = { before: unknown; after: unknown; observedRevision: number; scope?: unknown; predecessorOperationId?: string };
/** Two edits of one field made in a row: the words and the time of the last, the words and the version the first was made on. */
export function continuedEdit<Action extends Edit>(prior: Action | undefined, next: Action): Action {
  if (!prior || !equalValues(prior.after, next.before) || !equalValues(prior.scope ?? null, next.scope ?? null)) return next;
  const { predecessorOperationId: _replaced, ...last } = next;
  return { ...last, before: prior.before, observedRevision: prior.observedRevision,
    ...(prior.predecessorOperationId && { predecessorOperationId: prior.predecessorOperationId }) } as Action;
}

/**
 * The own Save whose accepted words opened the first of these waiting edits. Once an answer takes the waiting Saves off the queue, it is the only
 * evidence that the stored words are the person's own; without it the server takes them for another device's change.
 */
export function acceptedOwnOpening<Save extends { generation: number }>(waiting: Record<string, Save>, opening: unknown, edit: (save: Save) => Edit | undefined) {
  const [first] = Object.values(waiting).sort((one, other) => one.generation - other.generation).flatMap(save => edit(save) ?? []);
  const id = first?.predecessorOperationId;
  return id && !own(waiting, id) && equalValues(first.before, opening) ? { predecessorOperationId: id } : undefined;
}
