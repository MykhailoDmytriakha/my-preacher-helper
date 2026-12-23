'use client';

import { useMemo } from 'react';

import { isLiveCollectionDocument, useDataCollection } from '@/data-engine/react.client';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useResolvedUid } from '@/hooks/useResolvedUid';
import { listReadState } from '@/utils/listReadState';
import { findScriptureUsage } from '@/utils/scriptureUsage';

import type { StudyNote } from '@/models/models';
import type { AppLocale } from '@/utils/appLocale';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

const ownedRows = (state: ReturnType<typeof useDataCollection>['state'], uid: string | null | undefined) => (state?.documents ?? [])
  .filter(isLiveCollectionDocument)
  .flatMap(row => row.value.userId === uid ? [{ ...row.value, id: row.resource.id }] : []);

/** Personal notes for the first reader panel; the broader material overview is a separate step. */
export function useScriptureUsage(reference: ScriptureRefShape, currentNoteId: string, locale: AppLocale) {
  const { uid, isAuthLoading } = useResolvedUid();
  const notes = useDataCollection(uid ? 'studyNotes' : null);
  const online = useOnlineStatus();
  const results = useMemo(() => {
    return findScriptureUsage(reference, { currentNoteId, locale,
      notes: ownedRows(notes.state, uid) as unknown as StudyNote[], sermons: [], groups: [] });
  }, [reference, currentNoteId, locale, uid, notes.state]);
  const read = listReadState({ loading: isAuthLoading || notes.loading, error: notes.error, complete: notes.state?.complete === true });
  return {
    results,
    loading: read === 'loading',
    // A complete saved list stays complete whatever becomes of its recheck; without a network the panel says what it shows.
    complete: online && read === 'ready',
    error: read === 'failed',
    retry: () => Promise.allSettled([notes.refresh()]),
  };
}
