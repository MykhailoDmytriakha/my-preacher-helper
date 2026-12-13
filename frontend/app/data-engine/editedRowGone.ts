import { v5 as uuidV5 } from 'uuid';

import { object } from './fieldValues';
import { missingAutosaveRowTargets } from './rowFieldAutosave';

import type { CommitRequest } from './commits';
import type { EditorRecord } from './controller';
import type { ManualPath } from './manualScope';
import type { SessionCheckpoint } from './session';
import type { DocumentData, Json } from './types';

/** Rows of lists this device edited and another device deleted (or deleted and created again under the same id). */
export interface EditedRowGone {
  /** The latest words of the compared fields of those rows, as they stand in the person's draft. */
  words: string[];
  /** The rows: their list and identity. */
  rows: { list: string; id: string }[];
}

const rowIn = (list: Json | undefined, id: string) => Array.isArray(list) && list.some(row => object(row) && row.id === id);

/** What a document holds at a conflict path through the keyed rows of a list (`id:<id>` names a row). */
function valueAt(data: DocumentData | null, path: readonly string[]): Json | undefined {
  let current: Json | undefined = data ?? undefined;
  for (const key of path) {
    if (Array.isArray(current) && key.startsWith('id:')) current = current.find(item => object(item) && item.id === key.slice(3));
    else if (object(current) && Object.prototype.hasOwnProperty.call(current, key)) current = current[key];
    else return undefined;
  }
  return current;
}

/**
 * The words the person wrote at a conflict path, as the draft holds them now: a text field is its words; a whole row is every
 * text of it that the person changed since the opening.
 */
function wordsAt(checkpoint: SessionCheckpoint, path: readonly string[]): string[] {
  const now = valueAt(checkpoint.draft, path);
  if (typeof now === 'string') return now ? [now] : [];
  if (!object(now)) return [];
  // Deleting the thought compares the entire row even when only a tag or a point changed.
  // Show the thought being kept, never the point's internal id.
  if (path.length === 2 && path[0] === 'thoughts') return typeof now.text === 'string' && now.text ? [now.text] : [];
  const opening = valueAt(checkpoint.confirmed.value, path);
  return Object.entries(now).flatMap(([key, value]) => key !== 'id' && typeof value === 'string' && value
    && (!object(opening) || opening[key] !== value) ? [value] : []);
}

/**
 * «Edited here, deleted there.» The answer to such a comparison cannot be «keep mine»: there is no row left to write into, and
 * the engine refuses on purpose (`The edited item is gone`). Whoever shows the question asks this first, so a button that
 * cannot work is never offered as alive and the person can still read his words.
 *
 * A removed thought has nowhere to accept its text, tags or placement. In the other lists «keep mine» writes the row back with its words (a service step, an
 * entry of a prayer, a basis of a theme), or they ask it in their own way (a section of a council, a preaching date): nothing is switched
 * off there.
 *
 * A row is gone by either evidence, and the one that finds it is enough: the conflict names a row the stored copy does not
 * have (the list may be missing altogether), or a waiting Save was captured for a row whose identity or birth the stored copy
 * does not have (the same id created again is another row). The words are the LATEST in the draft, never those of the first Save.
 */
export function editedRowGone(checkpoint: SessionCheckpoint, purpose: 'comparison' | 'recovery' = 'comparison',
  selection?: readonly ManualPath[]): EditedRowGone | undefined {
  const stored = checkpoint.remoteCandidate?.value;
  if (!stored || checkpoint.remoteCandidate?.metadata?.deleted) return undefined;
  const rows = new Map<string, { list: string; id: string }>();
  const words = new Set<string>();
  const note = (list: string, id: string, ...said: string[]) => {
    // A window preserves only the rows it selects (the thought, the basis it edits). Other fields retain their own decisions.
    if (selection && !selection.some(path => path[0] === list && (path.length === 1 || (typeof path[1] === 'object' && path[1].id === id)))) return;
    // A working Keep button does not make the other choice safe to discard the person's words.
    // When accepting the stored version, keep the deleted rows from any list in a separate draft.
    if (purpose === 'comparison' && (list !== 'thoughts' || !said.length)) return;
    // Outline paths also use id:… for points nested in sections. Only a real row that survives
    // in the local draft can be returned as a separate copy by this comparison.
    if (!rowIn(checkpoint.draft?.[list], id)) return;
    rows.set(JSON.stringify([list, id]), { list, id });
    said.forEach(item => words.add(item));
  };
  for (const { path } of checkpoint.conflicts) {
    const [list, key] = path;
    if (!key?.startsWith('id:')) continue;
    const id = key.slice(3);
    if (rowIn(checkpoint.confirmed.value?.[list], id) && !rowIn(stored[list], id)) note(list, id, ...wordsAt(checkpoint, path));
  }
  for (const intent of Object.values(checkpoint.pending)) {
    const request = { baseline: checkpoint.confirmed, ...intent } as unknown as CommitRequest;
    for (const { list, id, words: said } of missingAutosaveRowTargets(stored, request, checkpoint.draft, checkpoint.conflicts)) note(list, id, ...(said ? [said] : []));
  }
  return rows.size ? { words: [...words], rows: [...rows.values()] } : undefined;
}

/**
 * The deleted rows put back over the version the person took, as a copy of their own: the saved document stays as it is, and the
 * words wait where unsent work is offered, to be returned by an explicit act. Opening that copy must never turn
 * an old edit into a replacement of a different row that happens to have the same id.
 */
export function goneRowsCopy(checkpoint: SessionCheckpoint, gone: EditedRowGone): { base: DocumentData; value: DocumentData } | undefined {
  const base = checkpoint.remoteCandidate?.value, draft = checkpoint.draft;
  if (!base || !draft) return undefined;
  const value: DocumentData = { ...base };
  let changed = false;
  for (const { list, id } of gone.rows) {
    const row = Array.isArray(draft[list]) ? (draft[list] as Json[]).find(item => object(item) && item.id === id) : undefined;
    if (row === undefined) continue;
    const rows = Array.isArray(value[list]) ? [...value[list] as Json[]] : [];
    if (!object(row)) continue;
    if (rowIn(rows, id)) {
      const copy: DocumentData = { ...row, id: recoveryRowId(checkpoint, list, id, rows) };
      // A new thought starts outside the outline. Its former place belongs to the replacement now.
      if (list === 'thoughts') {
        delete copy.outlinePointId;
        delete copy.subPointId;
        delete copy.position;
      }
      rows.push(copy);
    } else rows.push(row);
    value[list] = rows;
    changed = true;
  }
  return changed ? { base, value } : undefined;
}

/** A repeated answer produces the same copy. Neither another stored row nor an unsent addition can own its id. */
function recoveryRowId(checkpoint: SessionCheckpoint, list: string, id: string, rows: Json[]): string {
  const { resource, metadata } = checkpoint.confirmed;
  const key = ['recovered-row', resource.collection, resource.id, metadata?.generation, list, id, Object.keys(checkpoint.pending).sort()];
  let attempt = 0;
  let candidate: string;
  do {
    candidate = uuidV5(JSON.stringify([...key, attempt++]), uuidV5.URL);
  } while (rowIn(rows, candidate) || rowIn(checkpoint.draft?.[list], candidate));
  return candidate;
}

const said = (value: Json | undefined): string[] => typeof value === 'string' && value.trim() ? [value.trim()] : [];
const questionsOf = (row: DocumentData): string[] => Array.isArray(row.questions)
  ? row.questions.flatMap(item => object(item) ? said(item.question) : []) : [];
const optionsOf = (row: DocumentData): string[] => Array.isArray(row.options) ? row.options.flatMap(item => object(item) ? said(item.text) : []) : [];
const placesOf = (row: DocumentData): string[] => Array.isArray(row.scriptureRefs) ? row.scriptureRefs.flatMap(said) : [];
const churchName = (row: DocumentData): string[] => object(row.church) ? said(row.church.name) : [];

/**
 * The words of one row by which the person knows it. A list that is not named here falls back to the texts every row of this app
 * writes its words in, so a new list is still shown by something readable and never by the document alone.
 */
const ROW_WORDS: Record<string, (row: DocumentData) => string[]> = {
  thoughts: row => said(row.text),
  preachDates: row => [...said(row.date), ...churchName(row), ...said(row.audience), ...said(row.notes)],
  topics: row => [...said(row.title), ...said(row.summary), ...questionsOf(row), ...said(row.decision), ...optionsOf(row)],
  steps: row => [...said(row.title), ...said(row.body)],
  bases: row => [...said(row.title), ...said(row.text)],
  updates: row => said(row.text),
};
const fallbackWords = (row: DocumentData) => ['title', 'text', 'body', 'notes', 'summary', 'description', 'name'].flatMap(key => said(row[key]));

/** What a copy kept for a deleted row says about itself: the list it came from and the words of the rows it holds. */
export interface KeptRowCopy { list: string; words: string }

/**
 * The words of a kept copy whose rows the saved document no longer has, from whatever list they came from: a thought, a preaching date,
 * a section of a council, a basis of a theme. The list of unsent changes names the copy by them, never by the document alone.
 */
export function keptRowCopy(record: EditorRecord): KeptRowCopy | undefined {
  const { draft, confirmed } = record.checkpoint;
  if (!record.retainedManualChoice || !draft) return undefined;
  for (const [list, rows] of Object.entries(draft)) {
    if (!Array.isArray(rows)) continue;
    const kept = rows.flatMap(row => object(row) && typeof row.id === 'string' && !rowIn(confirmed.value?.[list], row.id) ? [row] : []);
    const words = kept.flatMap(row => { const own = (ROW_WORDS[list] ?? fallbackWords)(row); return own.length ? own : placesOf(row); });
    if (words.length) return { list, words: [...new Set(words)].join('\n').slice(0, 500) };
  }
  return undefined;
}

/**
 * The sentence that names such a copy in the list of unsent changes. It says only what is always true of a kept copy: its row is not in the
 * saved version. A copy is also kept for a row that was added here and never deleted anywhere, so «deleted» is never claimed.
 */
export const keptCopyTitleKey = (list: string) => ['thoughts', 'preachDates', 'topics', 'steps', 'bases', 'updates'].includes(list)
  ? `dataSync.keptCopy.${list}` : 'dataSync.keptCopy.other';
