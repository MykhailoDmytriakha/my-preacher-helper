import { useRef } from 'react';

import { useDataDocument, useDocumentActions } from '@/data-engine/react.client';
import { newClientId } from '@/utils/clientId';
import { deepCleanUndefined } from '@/utils/deepCleanUndefined';
import { findPointSection, movePoint, type SectionKey } from '@/utils/outlineDnd';
import { scratchIdentityAfterMove, scratchLandingAnchor, scratchUndoMatches, type PlaceScratchNotes } from '@/utils/scratchMoveUndo';
import { moveNoteTo } from '@/utils/scratchOrder';
import {
  materializedNoteId, OLD_REMINDER_CREATED_AT, outlineNoteSketches, outlineNoteTargetOf, resolveScratchDestination, sameScratchPlace, scratchNoteAt, scratchPlaceOf, outlineOrEmpty, outlineWithPoint, outlineWithSubPoint, outlineWithoutPoint, outlineWithoutSubPoint,
  placeScratchNotes, placeScratchNotesWithReminders, scratchNotesAtPlace,
} from '@/utils/scratchPlacement';
import { readOutlineNoteText, readOutlineTitleText, withOutlineNoteText, withOutlineTitleText, type OutlineNoteTarget } from '@/utils/sermonNoteText';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import { useScratchAdditions } from './useScratchAdditions';

import type { DocumentData, Json } from '@/data-engine/types';
import type { ScratchNote, Sermon, SermonOutline } from '@/models/models';

const chooseFirst = () => Object.assign(new Error('Resolve the conflict before moving notes'), { code: 'resolve-version-first' });

type ScratchPatch = { text?: string; section?: ScratchNote['section'] | null };

const notesOf = (document: DocumentData): ScratchNote[] => (document.scratch ?? []) as unknown as ScratchNote[];
const outlineOf = (document: DocumentData) => document.outline as unknown as SermonOutline | undefined;
/** The outline changes through the same rule as every other structure editor: thoughts follow their points. */
const withOutline = (document: DocumentData, outline: SermonOutline): DocumentData =>
  deepCleanUndefined(replaceSermonOutline(document as unknown as Sermon, outline)) as unknown as DocumentData;
const withNotes = (document: DocumentData, notes: ScratchNote[]): DocumentData => ({ ...document, scratch: notes as unknown as Json });
function existing(document: DocumentData | null): DocumentData {
  if (!document) throw new Error('The sermon is not available for scratch editing');
  return document;
}

/** Scratch domain operations; the shared editor owns persistence, merging and delivery. */
export function useScratchDataDocument(sermonId: string | null) {
  const document = useDataDocument(sermonId ? { collection: 'sermons', id: sermonId } : null, { slot: 'scratch' });
  const actions = useDocumentActions();
  const additions = useScratchAdditions(document);
  const stagedPointIds = useRef(new Set<string>());
  // useDataDocument publishes failures. Void UI callbacks must not add an unhandled rejection.
  const write = (change: (sermon: DocumentData) => DocumentData) => {
    const captured = document.update(current => change(existing(current)));
    void captured.catch(() => undefined);
    return captured;
  };
  const mutateNotes = (mutate: (notes: ScratchNote[]) => ScratchNote[]) => write(sermon => withNotes(sermon, mutate(notesOf(sermon))));
  /**
   * A deletion is committed at once, not after the editor's short autosave pause: its «Undo» restores
   * through a separate commit that reads what was submitted, and must find the deletion already there.
   */
  const commitNow = (change: (sermon: DocumentData) => DocumentData): Promise<void> =>
    Promise.resolve(document.commit(current => change(existing(current)))).then(() => undefined, () => undefined);
  /** One gesture, one write: a new point and the notes it was made from land together. */
  const createPointWithScratch = async (section: SectionKey, title: string, noteIds: readonly string[], pointId: string,
    retry?: 'same' | 'edited'): Promise<boolean> => {
    if (additions.reviewingNow()) throw chooseFirst();
    const text = title.trim();
    if (!text) return false;
    let savedAsShown = true;
    await document.commit((current, confirmed) => {
      const sermon = existing(current);
      const outline = outlineOrEmpty(outlineOf(sermon));
      const place = { section, pointId, subPointId: null };
      const target = { kind: 'point', id: pointId } as const;
      const present = resolveScratchDestination(outline, place);
      const saved = confirmed?.value && resolveScratchDestination(outlineOf(confirmed.value), place);
      if (retry === 'same' && (present || saved || stagedPointIds.current.has(pointId))) {
        // A failed save can still have captured the point. Retry persistence without repeating the move or title edit.
        const stillFiled = new Set(notesOf(sermon).filter(note => sameScratchPlace(scratchPlaceOf(note, outline), place)).map(note => note.id));
        savedAsShown = Boolean(present && sameScratchPlace(present, place)
          && readOutlineTitleText(outline, target) === text && noteIds.every(id => stillFiled.has(id)));
        return sermon;
      }
      if (retry === 'edited' && (saved || present?.subPointId || (!present && stagedPointIds.current.has(pointId)))) {
        throw Object.assign(new Error('The collected point has already been saved'), { code: 'scratch-collection-already-saved' });
      }
      const liveIds = new Set(notesOf(sermon).map(note => note.id));
      if (noteIds.some(id => !liveIds.has(id))) {
        throw Object.assign(new Error('A selected scratch note is no longer available'), { code: 'scratch-collection-selection-changed' });
      }
      const priorSection = findPointSection(outline, pointId);
      let nextOutline = priorSection ? withOutlineTitleText(outline, target, text) ?? outline
        : outlineWithPoint(outline, section, { id: pointId, text });
      if (priorSection && priorSection !== section) nextOutline = movePoint(nextOutline, pointId, section, nextOutline[section].length);
      const next = withOutline(sermon, nextOutline);
      const notes = notesOf(next);
      const byId = new Map(notes.map(note => [note.id, note]));
      // A revised draft keeps the relative order of notes already filed here.
      const unfiled = noteIds.filter(id => {
        const note = byId.get(id);
        return note && !sameScratchPlace(scratchPlaceOf(note, nextOutline), place);
      });
      stagedPointIds.current.add(pointId);
      return unfiled.length ? withNotes(next, placeScratchNotes(notes, unfiled, place)) : next;
    });
    stagedPointIds.current.delete(pointId);
    return savedAsShown;
  };
  // Staging even one unrelated edit here would block either answer to the pending form.
  const writeOutline = (change: (sermon: DocumentData) => DocumentData) => {
    if (additions.reviewingNow()) return false;
    return write(change);
  };
  // A title can leave its input once the shared editor takes it. It still owns local write failures.
  const addOutlinePoint = (section: SectionKey, title: string) => {
    const text = title.trim();
    return Boolean(text) && writeOutline(sermon => withOutline(sermon, outlineWithPoint(outlineOf(sermon), section, { id: newClientId(), text }))) !== false;
  };
  const addOutlineSubPoint = (pointId: string, title: string) => {
    const text = title.trim();
    return Boolean(text) && writeOutline(sermon => withOutline(sermon, outlineWithSubPoint(outlineOf(sermon), pointId, { id: newClientId(), text }))) !== false;
  };
  /** A point's or sub-point's title, through the same outline rule the structure screens use. */
  const renameOutlineTitle = (target: OutlineNoteTarget, title: string) => {
    const text = title.trim();
    if (!text) return false;
    return writeOutline(sermon => {
      const outline = withOutlineTitleText(outlineOrEmpty(outlineOf(sermon)), target, text);
      return outline ? withOutline(sermon, outline) : sermon;
    }) !== false;
  };
  /** A sub-point goes; its notes, its old reminder and its thoughts stay on the point (the outline rule). */
  const removeOutlineSubPoint = (subPointId: string) => writeOutline(sermon => withOutline(sermon, outlineWithoutSubPoint(outlineOf(sermon), subPointId)));
  /** A point goes; its notes, its old reminder and its thoughts stay in the part it stands in now (the outline rule). */
  const removeOutlinePoint = (pointId: string) => writeOutline(sermon => withOutline(sermon, outlineWithoutPoint(outlineOf(sermon), pointId)));
  /** The node's old reminder set to `text` (cleared when undefined), through the same outline rule. */
  const withReminder = (sermon: DocumentData, target: OutlineNoteTarget, text: string | undefined): DocumentData => {
    const outline = withOutlineNoteText(outlineOrEmpty(outlineOf(sermon)), target, text);
    return outline ? withOutline(sermon, outline) : sermon;
  };
  const restoreScratchNote = async (note: ScratchNote): Promise<ScratchNote | null> => {
    if (additions.restore && (additions.hold || additions.get(note.id))) return additions.restore(note, []);
    if (!note.text.trim()) return null;
    if (!sermonId) throw new Error('The sermon is not available for scratch editing');
    const reminder = outlineNoteTargetOf(note.id);
    if (reminder) {
      // Undo of a cleared reminder writes it back into its node. If the node got other words meanwhile, or is
      // gone, the deleted words come back as an ordinary note where the node is (or was) — never dropped.
      await actions.commit({ collection: 'sermons', id: sermonId }, current => {
        const sermon = existing(current);
        const outline = outlineOrEmpty(outlineOf(sermon));
        const now = readOutlineNoteText(outline, reminder)?.text;
        if (now === note.text) return sermon;
        const restored = !now?.trim() ? withOutlineNoteText(outline, reminder, note.text) : undefined;
        if (restored) return withOutline(sermon, restored);
        const id = materializedNoteId(reminder, note.text);
        const notes = notesOf(sermon);
        if (notes.some(item => item.id === id)) return sermon;
        const place = scratchPlaceOf({ ...note, id }, outline);
        return withNotes(sermon, [scratchNoteAt(place, { id, text: note.text, createdAt: OLD_REMINDER_CREATED_AT }), ...notes]);
      });
      return note;
    }
    let restored: ScratchNote | null = null;
    await actions.commit({ collection: 'sermons', id: sermonId }, current => {
      const sermon = existing(current);
      const notes = notesOf(sermon);
      const prior = notes.find(item => item.id === note.id);
      restored = prior ?? note;
      return prior ? sermon : { ...sermon, scratch: [note, ...notes] as unknown as Json };
    });
    return restored;
  };
  const addScratchNote = async (note: ScratchNote, attemptedTexts: readonly string[] = []): Promise<ScratchNote | null> => {
    if (!note.text.trim() || !sermonId) return null;
    if (additions.hold) return additions.hold(note, attemptedTexts);
    let captured = note;
    await document.commit(current => {
      const sermon = existing(current);
      const notes = notesOf(sermon);
      const prior = notes.find(item => item.id === note.id);
      if (!prior) return withNotes(sermon, [note, ...notes]);
      if (prior.createdAt === note.createdAt && prior.text === note.text) {
        captured = prior;
        return sermon;
      }
      if (prior.createdAt !== note.createdAt || !attemptedTexts.includes(prior.text)) {
        throw Object.assign(new Error('The scratch note changed before retry'), { code: 'decision-changed' });
      }
      captured = { ...prior, text: note.text };
      return withNotes(sermon, notes.map(item => item === prior ? captured : item));
    }, { kind: 'sermon-scratch-add' });
    return captured;
  };
  const addRecordedScratchNote = async (text: string, recordingId: string, recordedAt?: number): Promise<ScratchNote | null> => {
    if (!text.trim() || !recordingId) return null;
    const candidate: ScratchNote = { id: `audio:${recordingId}`, text: text.trim(), createdAt: new Date(recordedAt ?? Date.now()).toISOString() };
    if (additions.hold) return additions.hold(candidate, 'voice');
    let accepted: ScratchNote | null = null;
    // The recorder can discard its audio as soon as this resolves. Queue the note before that happens.
    await document.commit(current => {
      const sermon = existing(current);
      const notes = notesOf(sermon);
      const prior = notes.find(note => note.id === candidate.id);
      accepted = prior ?? candidate;
      if (prior) return sermon;
      // New notes stand on top; one recognized late (sent again after a failure) goes below those spoken after it.
      const below = recordedAt === undefined ? 0 : notes.findIndex(note => !(Date.parse(note.createdAt) > recordedAt));
      const at = below < 0 ? notes.length : below;
      return withNotes(sermon, [...notes.slice(0, at), candidate, ...notes.slice(at)]);
    }, { kind: 'sermon-scratch-add' });
    return accepted;
  };
  const updateScratchNote = (noteId: string, patch: ScratchPatch) => {
    const staged = additions.get(noteId);
    if (staged && typeof patch.text === 'string') return additions.change(staged, patch.text);
    const reminder = outlineNoteTargetOf(noteId);
    if (reminder) {
      if (typeof patch.text === 'string') write(sermon => withReminder(sermon, reminder, patch.text));
      return;
    }
    updateRealNote(noteId, patch);
  };
  const updateRealNote = (noteId: string, patch: ScratchPatch) => mutateNotes(notes => notes.map(note => {
    if (note.id !== noteId) return note;
    const next = { ...note };
    if (typeof patch.text === 'string') next.text = patch.text;
    if (Object.prototype.hasOwnProperty.call(patch, 'section')) {
      if (patch.section) next.section = patch.section;
      else delete next.section;
    }
    return next;
  }));
  const state = document.state;
  const isWritePending = Boolean(state && (!state.durable || state.checkpoint.dirty
    || Object.keys(state.checkpoint.pending).length > 0
    || (document.status && document.status.phase !== 'saved')));

  const isScratchNoteCaptured = (note: ScratchNote) => {
    if (!state?.durable || state.captureFailed || state.preparing || state.error) return false;
    const { checkpoint } = state;
    if (checkpoint.guardedScratchText || checkpoint.conflicts.length) return false;
    const includes = (value: DocumentData | null) => Boolean(value && notesOf(value).some(candidate =>
      candidate.id === note.id && candidate.createdAt === note.createdAt && candidate.text === note.text));
    const pending = Object.values(checkpoint.pending);
    if (!pending.length) return !checkpoint.dirty && includes(checkpoint.confirmed.value);
    const current = pending.filter(intent => intent.generation === checkpoint.editGeneration);
    return current.length > 0 && current.every(intent => includes(intent.value));
  };

  const saveScratchPlacement: PlaceScratchNotes = (noteIds, place, beforeId, onPlaced, undoOf) => {
    // A rejected move must not become part of the draft used to answer an unrelated question.
    if (additions.reviewingNow()) return Promise.reject(chooseFirst());
    let matchesUndo: ((value: DocumentData | null) => boolean) | undefined;
    const apply = (sermon: DocumentData) => {
      const outline = outlineOf(sermon);
      const notes = notesOf(sermon);
      const destination = resolveScratchDestination(outline, place);
      const neighbour = beforeId && (notes.find(note => note.id === beforeId)
        ?? outlineNoteSketches(outline).find(note => note.id === beforeId));
      if (!destination || (beforeId && (!neighbour || !sameScratchPlace(scratchPlaceOf(neighbour, outline), destination)))) {
        throw Object.assign(new Error('The shown scratch placement is no longer available'), { code: 'scratch-placement-gap-gone' });
      }
      if (undoOf) {
        const shown = [...outlineNoteSketches(outline), ...notes];
        const moved = noteIds.flatMap(id => {
          const note = shown.find(candidate => candidate.id === id);
          return note ? [scratchIdentityAfterMove(note)] : [];
        });
        const at = shown.findIndex(note => note.id === beforeId);
        const left = at > 0 && scratchNotesAtPlace(shown.slice(0, at), outline, destination).findLast(note => !noteIds.includes(note.id));
        const landing = { place: destination, before: neighbour ? scratchLandingAnchor(neighbour) : undefined,
          after: left ? scratchLandingAnchor(left) : undefined };
        matchesUndo = value => Boolean(value && moved.length === noteIds.length
          && scratchUndoMatches(notesOf(value), outlineOf(value), landing, moved));
      }
      const placed = placeScratchNotesWithReminders(outline, notes, noteIds, destination, beforeId);
      return withNotes(placed.outline && placed.outline !== outline ? withOutline(sermon, placed.outline) : sermon, placed.notes);
    };
    const move = { ids: noteIds, place, beforeId: beforeId ?? null, time: actions.captureActionTime() ?? null, ...(undoOf && { undoOf }) };
    const captured = document.commit(current => apply(existing(current)), { kind: 'sermon-scratch-placement', move }, onPlaced && (receipt => {
      if (receipt.kind !== 'submitted' || !receipt.requestId) return;
      const check = matchesUndo;
      const acceptedUndo = check && receipt.persistence.then(({ value }) => check(value), () => null);
      onPlaced({ operationId: receipt.requestId, ...(acceptedUndo && { acceptedUndo }) });
    }));
    void captured.catch(() => undefined);
    return captured;
  };

  return {
    ...document,
    notes: document.data ? additions.visible(notesOf(document.data)) : [],
    retryScratchAdditions: additions.retry,
    isReviewing: additions.reviewing,
    isScratchDraft: (id: string) => Boolean(additions.get(id)),
    outline: document.data?.outline as unknown as SermonOutline | undefined,
    addScratchNote,
    isScratchNoteCaptured,
    addRecordedScratchNote,
    restoreScratchNote,
    updateScratchNote,
    captureScratchText: (note: ScratchNote) => additions.get(note.id)
      ? (text: string) => additions.change(note, text) : document.captureSermonNoteText(
      outlineNoteTargetOf(note.id) ?? { kind: 'scratch', id: note.id, createdAt: note.createdAt }, note.text,
    ),
    /** Resolves once the deletion is submitted; «Undo» waits for it, so it never restores before the delete lands. */
    deleteScratchNote: (noteId: string): Promise<void> => {
      const staged = additions.get(noteId);
      if (staged) return additions.change(staged);
      const reminder = outlineNoteTargetOf(noteId);
      return reminder
        ? commitNow(sermon => withReminder(sermon, reminder, undefined))
        : commitNow(sermon => withNotes(sermon, notesOf(sermon).filter(note => note.id !== noteId)));
    },
    moveScratchNote: (noteId: string, neighbourIds: string[], index: number) => mutateNotes(notes => moveNoteTo(notes, noteId, neighbourIds, index)),
    setScratchNoteSection: (noteId: string, section: ScratchNote['section'] | null) => updateScratchNote(noteId, { section }),
    placeScratchNotes: saveScratchPlacement,
    createPointWithScratch,
    addOutlinePoint,
    addOutlineSubPoint,
    removeOutlinePoint,
    renameOutlineTitle,
    removeOutlineSubPoint,
    isWritePending,
    scratchRevision: state?.checkpoint.editGeneration ?? 0,
  };
}
