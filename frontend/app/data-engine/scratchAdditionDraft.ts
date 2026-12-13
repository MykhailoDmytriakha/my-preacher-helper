import { editorIdentity } from './editorIdentity';
import { equalValues } from './fieldValues';
import { restoreSketchFrame, sketchRows, withSketchRows } from './sermonScratchFrame';
import { DataSession } from './session';

import type { CheckpointRecoveryStore, EditorRecord } from './controller';
import type { ResourceSnapshot } from './types';
import type { ScratchNote } from '@/models/models';

export const scratchAdditionEditor = (id: string, generation: string) =>
  editorIdentity('unsent', { collection: 'sermons', id }, 'scratch-addition', generation);

export function scratchGeneration(owner: string | null, snapshot?: ResourceSnapshot) {
  if (owner && snapshot?.resource.collection === 'sermons' && snapshot.value?.userId === owner
    && !snapshot.metadata?.deleted) return snapshot.metadata?.generation;
}

function changed(): never {
  throw Object.assign(new Error('The scratch draft changed'), { code: 'decision-changed' });
}

export function scratchDraftNotes(record: EditorRecord) {
  const { confirmed, draft } = record.checkpoint;
  if (!confirmed.value || !draft || !equalValues(restoreSketchFrame(draft, confirmed.value), confirmed.value)) return changed();
  const before = sketchRows(confirmed.value), after = sketchRows(draft);
  if (!before || !after || after.length <= before.length || !equalValues(after.slice(after.length - before.length), before)) return changed();
  return after.slice(0, after.length - before.length);
}

export function scratchDraftPreview(record: EditorRecord) {
  const { confirmed } = record.checkpoint;
  const generation = scratchGeneration(record.owner, confirmed);
  if (!generation || record.editorId !== scratchAdditionEditor(confirmed.resource.id, generation)) return;
  return scratchDraftNotes(record).map(note => note.text).join('\n');
}

/** An ordinary, recoverable checkpoint. Only the new cards differ from the confirmed sermon. */
export function scratchAdditionDraft(owner: string, id: string, generation: string, store: CheckpointRecoveryStore,
  active: () => void) {
  const editorId = scratchAdditionEditor(id, generation);
  const verify = (basis: ResourceSnapshot) => {
    active();
    if (basis.resource.id !== id || scratchGeneration(owner, basis) !== generation) changed();
  };
  const read = async () => {
    active();
    const record = await store.read(owner, editorId);
    active();
    if (record) verify(record.checkpoint.confirmed);
    return record;
  };
  const write = async (record: EditorRecord | undefined, basis: ResourceSnapshot, notes: readonly ScratchNote[]) => {
    verify(basis);
    if (record && (!record.checkpoint.dirty || Object.keys(record.checkpoint.pending).length || record.prepared || record.unfinalized.length)) changed();
    const existing = sketchRows(basis.value!);
    if (!existing || notes.some(note => existing.some(row => row.id === note.id))) return changed();
    const session = new DataSession(basis);
    if (notes.length) session.edit(withSketchRows(basis.value!, [...notes, ...existing]));
    const next: EditorRecord = { owner, editorId, checkpoint: session.checkpoint(), prepared: null, unfinalized: [], autoSaveOnResume: true };
    if (!record) await store.create(next);
    else if (!await store.replaceClosedDraft?.(record, next)) changed();
    active();
  };
  return {
    owner, editorId, generation,
    list: async () => {
      const record = await read();
      return record?.checkpoint.dirty && !Object.keys(record.checkpoint.pending).length ? scratchDraftNotes(record) : [];
    },
    add: async (basis: ResourceSnapshot, note: ScratchNote, attempted: readonly string[] | 'voice') => {
      const record = await read();
      const notes = record ? scratchDraftNotes(record) : [];
      const prior = notes.find(item => item.id === note.id);
      if (prior && (attempted === 'voice' || equalValues(prior, note))) return notes;
      if (prior && (prior.createdAt !== note.createdAt || !attempted.includes(prior.text))) return changed();
      const next = prior ? notes.map(item => item === prior ? note : item) : [note, ...notes];
      await write(record, basis, next);
      return next;
    },
    change: async (note: ScratchNote, text?: string) => {
      const record = await read();
      if (!record) return changed();
      const notes = scratchDraftNotes(record);
      const prior = notes.find(item => item.id === note.id);
      if (!prior || !equalValues(note, prior)) return changed();
      const next = text === undefined ? notes.filter(item => item !== prior)
        : notes.map(item => item === prior ? { ...item, text } : item);
      await write(record, record.checkpoint.confirmed, next);
      return next;
    },
    capture: async () => {
      const record = await read();
      if (!record) return;
      if (!record.checkpoint.dirty || !record.recoveryVersion || Object.keys(record.checkpoint.pending).length) return changed();
      return { notes: scratchDraftNotes(record), version: record.recoveryVersion };
    },
  };
}
