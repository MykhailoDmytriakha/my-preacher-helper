export type ActionTimeVisitor = (value: unknown, path: string[]) => unknown;

/** Visit declared leaves without copying unchanged branches. Dotted map keys are single path segments. */
export function visitActionTimePath(value: unknown, keys: readonly string[], visit: ActionTimeVisitor,
  missingKeys: (path: readonly string[]) => readonly string[] = () => [], path: string[] = []): unknown {
  if (!keys.length) return visit(value, path);
  if (!value || typeof value !== 'object') return value;
  const [key, ...rest] = keys;
  if (Array.isArray(value)) {
    if (key !== '[]') return value;
    const next = value.map((item, index) => visitActionTimePath(item, rest, visit, missingKeys, [...path, String(index)]));
    return next.some((item, index) => item !== value[index]) ? next : value;
  }
  const fields = value as Record<string, unknown>;
  let next = fields;
  const fieldsToVisit = key === '*' ? new Set([...Object.keys(fields), ...missingKeys(path)]) : [key];
  for (const field of fieldsToVisit) {
    const own = Object.hasOwn(fields, field);
    if (!own && rest.length) continue;
    const original = own ? fields[field] : undefined;
    const mapped = visitActionTimePath(original, rest, visit, missingKeys, [...path, field]);
    if (mapped === original) continue;
    next = { ...next, [field]: mapped };
    if (mapped === undefined) delete next[field];
  }
  return next;
}
