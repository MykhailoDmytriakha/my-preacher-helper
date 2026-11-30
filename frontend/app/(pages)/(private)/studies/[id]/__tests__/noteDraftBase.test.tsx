import { engineNote, storedReferences } from '@/hooks/useStudyNotesEngine';

import { resumedNoteBaseline } from '../noteDraftBase';

import type { NoteDraftPayload } from '../noteDraft';

// "Ps 50:12" typed in a Russian interface before references kept their Bible: stored without one.
const oldReference = { id: 'old-1', book: 'Psalms', chapter: 51, fromVerse: 12 };

describe('the base of a legacy note draft', () => {
  it('reads an old stored reference with its original representation available to the engine', () => {
    const read = engineNote({ userId: 'u1', title: 'Покаяние', content: 'Сердце чистое', tags: [], scriptureRefs: [oldReference] } as never, 'n1', 'ru');
    const baseline: NoteDraftPayload = { title: read.title ?? '', content: read.content, tags: read.tags, scriptureRefs: read.scriptureRefs, type: 'note' };
    // The screen reads the old reference with a Bible; the stored data has none.
    expect(baseline.scriptureRefs[0]).toHaveProperty('bible');

    const kept = { ...baseline, scriptureRefs: [oldReference] };

    const resumed = resumedNoteBaseline(kept, baseline, null, 'n1', 'ru');
    expect(resumed.scriptureRefs).toEqual(baseline.scriptureRefs);
    expect(storedReferences(resumed.scriptureRefs)).toEqual([oldReference]);
  });

  it('gives a copy without a readable base an unknown base only for the fields it would change', () => {
    const shown: NoteDraftPayload = { title: 'Phone title', content: 'Stored words', tags: ['kept'], scriptureRefs: [], type: 'note' };
    const restored: NoteDraftPayload = { ...shown, title: 'Old title', content: 'Old words' };
    for (const kept of [undefined, { content: 'one field only' }, 'not a payload', { ...shown, tags: 'not a list' }]) {
      expect(resumedNoteBaseline(kept, restored, shown, 'n1', 'en')).toEqual({ ...shown, title: null, content: null });
    }
  });

  it('resumes a kept base as it was written, unknown fields included', () => {
    const kept = { title: null, content: 'Built on these words', tags: [], scriptureRefs: [], type: 'note' };
    const restored: NoteDraftPayload = { title: 'Anything', content: 'Built on these words, and more', tags: [], scriptureRefs: [], type: 'note' };
    expect(resumedNoteBaseline(kept, restored, null, 'n1', 'en')).toEqual(kept);
  });
});
