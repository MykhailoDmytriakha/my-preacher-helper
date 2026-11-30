import { renderHook } from '@testing-library/react';

import { useDurableDraft } from '@/hooks/useDurableDraft';
import { draftKey, readDraft } from '@/utils/durableDraft';
import { findNoteDraftCopies } from '@/utils/newNoteDrafts';

import type { NoteDraftPayload } from '../noteDraft';

const owner = 'placeholder-owner';
const target = 'reserved-note-A';
const source = draftKey(owner, 'new', 'note', 'placeholder-opening');
const value = (content: string): NoteDraftPayload => ({ title: '', content, tags: [], scriptureRefs: [], type: 'note' });

function saveSource(creationTargetId?: string) {
  localStorage.setItem(source, JSON.stringify({ value: value('Unsent words'), savedAt: 1, creationTargetId }));
}

function openRecovery(docId: string) {
  return renderHook(() => useDurableDraft({
    uid: owner, docId, aggregate: 'note', value: value(''), enabled: false,
    confirmedValue: null, creationTargetId: 'next-note', findCopies: findNoteDraftCopies,
  }));
}

describe('new-note placeholder recovery', () => {
  beforeEach(() => localStorage.clear());

  it('keeps unknown precreate words readable at an existing destination without treating its identity as acceptance', () => {
    saveSource(target);
    const hook = openRecovery(target);
    expect(hook.result.current.recovered).toEqual(value('Unsent words'));
    expect(readDraft(source)?.value).toEqual(value('Unsent words'));
  });

  it('keeps an unconfirmed creation recoverable at its precreate address', () => {
    saveSource(target);
    const hook = openRecovery('new');
    expect(hook.result.current.recovered).toEqual(value('Unsent words'));
  });

  it('leaves a targetless legacy source at its precreate address', () => {
    saveSource();
    const hook = openRecovery(target);
    expect(hook.result.current.recovered).toBeNull();
    expect(readDraft(source)?.value).toEqual(value('Unsent words'));
    expect(findNoteDraftCopies(owner, 'new', 'note').map(copy => copy.value)).toEqual([value('Unsent words')]);
  });
});
