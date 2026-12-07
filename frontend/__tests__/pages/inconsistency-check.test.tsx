import { Sermon } from '@/models/models';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';
import { sermonHasInconsistentThoughts, thoughtTagIssue } from '@/utils/thoughtStructureConsistency';

// The real check the sermon page runs (BUG-20260929-tests-check-their-own-copy: this file used to
// hold a copy of it, so breaking the page's check left these tests green).
const checkForInconsistentThoughts = (sermon: Sermon): boolean => sermonHasInconsistentThoughts(sermon);

describe('Inconsistency Check Function', () => {
  // A base sermon for the tests
  const baseSermon: Sermon = {
    id: 'sermon-1',
    title: 'Test Sermon',
    verse: 'Test Verse',
    userId: 'user-1',
    date: '2023-01-01',
    thoughts: [],
    outline: {
      introduction: [{ id: 'intro-1', text: 'Introduction point 1' }],
      main: [{ id: 'main-1', text: 'Main point 1' }],
      conclusion: [{ id: 'concl-1', text: 'Conclusion point 1' }]
    }
  };

  it('returns false when sermon has no thoughts', () => {
    const sermon = { ...baseSermon, thoughts: [] };
    expect(checkForInconsistentThoughts(sermon)).toBe(false);
  });

  it('returns false when sermon has no outline', () => {
    const sermon = { ...baseSermon, outline: undefined };
    expect(checkForInconsistentThoughts(sermon)).toBe(false);
  });

  it('returns false when legacy structure tags match assignments', () => {
    const sermon = { 
      ...baseSermon, 
      thoughts: [
        {
          id: 'thought-1',
          text: 'Introduction thought',
          tags: ['Вступление'],
          date: '2023-01-01',
          outlinePointId: 'intro-1'
        },
        {
          id: 'thought-2',
          text: 'Main part thought',
          tags: ['Основная часть'],
          date: '2023-01-01',
          outlinePointId: 'main-1'
        },
        {
          id: 'thought-3',
          text: 'Conclusion thought',
          tags: ['Заключение'],
          date: '2023-01-01',
          outlinePointId: 'concl-1'
        }
      ]
    };
    
    expect(checkForInconsistentThoughts(sermon)).toBe(false);
  });

  it('returns false when new thoughts have outlinePointId without structure tags', () => {
    const sermon = {
      ...baseSermon,
      thoughts: [
        {
          id: 'thought-1',
          text: 'New outline-linked thought',
          tags: ['application'],
          date: '2023-01-01',
          outlinePointId: 'main-1'
        }
      ]
    };

    expect(checkForInconsistentThoughts(sermon)).toBe(false);
  });

  it('returns true when a thought has tag inconsistent with outline point', () => {
    const sermon = { 
      ...baseSermon, 
      thoughts: [
        {
          id: 'thought-1',
          text: 'Mismatched thought',
          tags: ['Вступление'], // Introduction tag
          date: '2023-01-01',
          outlinePointId: 'main-1' // But assigned to main point
        }
      ]
    };
    
    expect(checkForInconsistentThoughts(sermon)).toBe(true);
  });

  describe('a thought that carries a section tag and has no point', () => {
    const tagged = { id: 'thought-1', text: 'Tagged, not yet given a point', tags: ['Вступление'], date: '2023-01-01' };
    const lists = (place: Partial<Record<'introduction' | 'main' | 'conclusion' | 'ambiguous', string[]>>) =>
      ({ introduction: [], main: [], conclusion: [], ambiguous: [], ...place });

    it('contradicts nothing while it lies in the section its tag names', () => {
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged], structure: lists({ introduction: ['thought-1'] }) })).toBe(false);
    });

    it('contradicts nothing when no section list holds it: the tag alone says where it belongs', () => {
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged] })).toBe(false);
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged], structure: lists({}) })).toBe(false);
    });

    it('contradicts itself when it lies in another section or under review', () => {
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged], structure: lists({ main: ['thought-1'] }) })).toBe(true);
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged], structure: lists({ ambiguous: ['thought-1'] }) })).toBe(true);
    });

    it('contradicts itself when a second list holds it too, whichever list comes first', () => {
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged], structure: lists({ introduction: ['thought-1'], ambiguous: ['thought-1'] }) })).toBe(true);
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged], structure: lists({ introduction: ['thought-1'], main: ['thought-1'] }) })).toBe(true);
    });

    it('reads the lists from the older field and from their stored text alike', () => {
      const elsewhere = lists({ conclusion: ['thought-1'] }), inPlace = lists({ introduction: ['thought-1'] });
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged], thoughtsBySection: elsewhere })).toBe(true);
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [tagged], thoughtsBySection: inPlace })).toBe(false);
      expect(thoughtTagIssue(tagged, baseSermon.outline!, JSON.stringify(elsewhere))).toEqual({ kind: 'section-mismatch', against: 'placement', expected: 'conclusion' });
      expect(thoughtTagIssue(tagged, baseSermon.outline!, JSON.stringify(inPlace))).toBeNull();
    });

    it('says what the tag disagrees with', () => {
      expect(thoughtTagIssue(tagged, baseSermon.outline!, lists({ main: ['thought-1'] }))).toEqual({ kind: 'section-mismatch', against: 'placement', expected: 'main' });
      expect(thoughtTagIssue(tagged, baseSermon.outline!, lists({ ambiguous: ['thought-1'] }))).toEqual({ kind: 'section-mismatch', against: 'review', expected: null });
      expect(thoughtTagIssue({ ...tagged, outlinePointId: 'main-1' }, baseSermon.outline!)).toEqual({ kind: 'section-mismatch', against: 'point', expected: 'main' });
      expect(thoughtTagIssue({ ...tagged, outlinePointId: 'deleted-point' }, baseSermon.outline!)).toEqual({ kind: 'section-mismatch', against: 'missing-point', expected: null });
      expect(thoughtTagIssue({ ...tagged, tags: ['Вступление', 'Заключение'] }, baseSermon.outline!)).toEqual({ kind: 'multiple-tags' });
    });

    it('contradicts itself when its point is gone from the plan', () => {
      expect(checkForInconsistentThoughts({ ...baseSermon, thoughts: [{ ...tagged, outlinePointId: 'deleted-point' }] })).toBe(true);
    });

    it('is what a point moved to another section and then deleted leaves behind, and that closes no door (BUG-20261206-point-moved-then-deleted-leaves-thoughts-inconsistent)', () => {
      const plain = { id: 'plain', text: 'Placed by its point, no tag', tags: [], date: '2023-01-01', outlinePointId: 'intro-1' };
      const start: Sermon = { ...baseSermon, thoughts: [plain], structure: lists({ introduction: ['plain'] }) };
      // «Introduction point 1» goes to the conclusion: the write gives its thought the section tag.
      const moved = replaceSermonOutline(start, { introduction: [], main: baseSermon.outline!.main,
        conclusion: [...baseSermon.outline!.conclusion, ...baseSermon.outline!.introduction] });
      expect(moved.thoughts[0].tags).toEqual(['conclusion']);
      expect(checkForInconsistentThoughts(moved)).toBe(false);
      // Then the point is deleted: the thought keeps the tag, stays in the conclusion, and nothing is called inconsistent.
      const deleted = replaceSermonOutline(moved, { introduction: [], main: baseSermon.outline!.main, conclusion: baseSermon.outline!.conclusion });
      expect(deleted.thoughts[0]).toMatchObject({ tags: ['conclusion'], outlinePointId: null });
      expect(deleted.structure).toMatchObject({ conclusion: ['plain'] });
      expect(checkForInconsistentThoughts(deleted)).toBe(false);
    });
  });

  it('returns true when a thought has multiple structure tags', () => {
    const sermon = { 
      ...baseSermon, 
      thoughts: [
        {
          id: 'thought-1',
          text: 'Multiple tags thought',
          tags: ['Вступление', 'Основная часть'], // Both intro and main tags
          date: '2023-01-01'
        }
      ]
    };
    
    expect(checkForInconsistentThoughts(sermon)).toBe(true);
  });

  it('returns true when one thought is inconsistent among many consistent ones', () => {
    const sermon = { 
      ...baseSermon, 
      thoughts: [
        {
          id: 'thought-1',
          text: 'Introduction thought',
          tags: ['Вступление'],
          date: '2023-01-01',
          outlinePointId: 'intro-1'
        },
        {
          id: 'thought-2',
          text: 'Main part thought',
          tags: ['Основная часть'],
          date: '2023-01-01',
          outlinePointId: 'main-1'
        },
        {
          id: 'thought-3',
          text: 'Inconsistent thought',
          tags: ['Заключение'], // Conclusion tag
          date: '2023-01-01',
          outlinePointId: 'intro-1' // But assigned to intro point
        }
      ]
    };
    
    expect(checkForInconsistentThoughts(sermon)).toBe(true);
  });
}); 
