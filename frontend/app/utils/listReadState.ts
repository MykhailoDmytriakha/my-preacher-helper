/** Read presentation is independent of the rows retained on this device. */
export type ListReadState = 'ready' | 'loading' | 'incomplete' | 'failed';
export interface ListReadSource {
  loading?: boolean;
  error?: unknown;
  complete?: boolean;
  checking?: boolean;
}

/**
 * A combined total or absence claim requires every contributing source to have answered.
 *
 * A LIST READ WHOLE IS KNOWN, whatever becomes of its recheck: running, failed, or not possible without a network. The
 * engine keeps it whole and asks again by itself, so its numbers stay and nothing is said, exactly as offline. Only a list
 * not known whole is judged by its read. The failure stood first once, and a weak signal turned the totals the person had
 * just seen into dashes (BUG-20261223-failed-recheck-hides-known-totals).
 */
export function listReadState(...sources: readonly ListReadSource[]): ListReadState {
  const unknown = sources.filter(source => source.complete !== true);
  if (unknown.some(source => Boolean(source.error))) return 'failed';
  if (unknown.some(source => source.loading || (source.complete === false && source.checking))) return 'loading';
  if (unknown.some(source => source.complete === false)) return 'incomplete';
  return 'ready';
}
