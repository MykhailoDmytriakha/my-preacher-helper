import {
  carriesTags,
  newestChangeFirst,
  noteOpening,
  notesWithTags,
  otherNotesPerTag,
  readTagLens,
  sharedTagsBeyond,
  tagsMatchingQuery,
  tagsToOffer,
  withTagLens,
} from '@/utils/noteTagUsage';

const note = (id: string, tags: string[], updatedAt = '2026-11-01T10:00:00.000Z') => ({ id, tags, updatedAt });

const NOTES = [
  note('open', ['Христос', 'одежда', 'святость'], '2026-11-21T10:00:00.000Z'),
  note('light', ['Христос', 'слава Божья'], '2026-11-09T10:00:00.000Z'),
  note('wedding', ['Христос', 'святость', 'праведность'], '2026-09-27T10:00:00.000Z'),
  note('bride', ['святость', 'Христос'], '2026-02-02T10:00:00.000Z'),
  note('holy', ['святость'], '2026-06-18T10:00:00.000Z'),
  note('lower', ['христос'], '2026-05-01T10:00:00.000Z'),
];

describe('carriesTags', () => {
  it('keeps a note carrying every chosen tag, or at least one when asked for any', () => {
    expect(carriesTags(['Христос', 'святость'], ['Христос', 'святость'], 'all')).toBe(true);
    expect(carriesTags(['Христос'], ['Христос', 'святость'], 'all')).toBe(false);
    expect(carriesTags(['Христос'], ['Христос', 'святость'], 'any')).toBe(true);
    expect(carriesTags(['вера'], ['Христос', 'святость'], 'any')).toBe(false);
  });

  it('matches the exact text, as the Studies filter does', () => {
    expect(carriesTags(['христос'], ['Христос'])).toBe(false);
  });

  it('leaves every note in when no tag is chosen', () => {
    expect(carriesTags([], [])).toBe(true);
    expect(carriesTags(['вера'], [], 'any')).toBe(true);
  });
});

describe('otherNotesPerTag', () => {
  it('counts the notes other than the open one, and leaves out a tag only the open note carries', () => {
    const counts = otherNotesPerTag(NOTES, 'open');
    expect(counts.get('Христос')).toBe(3);
    expect(counts.get('святость')).toBe(3);
    expect(counts.has('одежда')).toBe(false);
    // Another spelling is another tag.
    expect(counts.get('христос')).toBe(1);
  });

  it('counts a note once even when it names a tag twice', () => {
    expect(otherNotesPerTag([note('a', ['вера', 'вера']), note('b', ['вера'])], 'x').get('вера')).toBe(2);
  });
});

describe('notesWithTags', () => {
  it('lists the notes with every chosen tag, newest change first, the open note left out', () => {
    expect(notesWithTags(NOTES, ['Христос', 'святость'], 'all', 'open').map(n => n.id)).toEqual(['wedding', 'bride']);
  });

  it('lists the notes with any chosen tag when asked for any', () => {
    expect(notesWithTags(NOTES, ['Христос', 'святость'], 'any', 'open').map(n => n.id)).toEqual(['light', 'wedding', 'holy', 'bride']);
  });

  it('lists nothing while no tag is chosen', () => {
    expect(notesWithTags(NOTES, [], 'all', 'open')).toEqual([]);
  });

  it('does not reorder the notes it was given', () => {
    const given = [...NOTES].reverse();
    notesWithTags(given, ['Христос'], 'all', 'open');
    expect(given.map(n => n.id)).toEqual([...NOTES].reverse().map(n => n.id));
  });
});

describe('newestChangeFirst', () => {
  it('puts the note changed last first', () => {
    expect([note('old', [], '2026-01-01T00:00:00.000Z'), note('new', [], '2026-02-01T00:00:00.000Z')].sort(newestChangeFirst).map(n => n.id)).toEqual(['new', 'old']);
  });
});

describe('tagsToOffer', () => {
  it('offers the open note\'s tags first in its order, then the others alphabetically', () => {
    const counts = otherNotesPerTag([...NOTES, note('faith', ['вера', 'благодать'])], 'open');
    const offer = tagsToOffer(['Христос', 'одежда', 'святость'], counts, 'ru');
    expect(offer.own).toEqual(['Христос', 'одежда', 'святость']);
    expect(offer.others).toEqual(['благодать', 'вера', 'праведность', 'слава Божья', 'христос']);
  });
});

describe('tagsMatchingQuery', () => {
  it('finds a tag by part of its text, case aside', () => {
    expect(tagsMatchingQuery(['Христос', 'образ Христа', 'святость'], 'хрис')).toEqual(['Христос', 'образ Христа']);
    expect(tagsMatchingQuery(['Христос'], '  ')).toEqual(['Христос']);
  });
});

describe('sharedTagsBeyond', () => {
  it('names what else a listed note shares with the open one, in the open note\'s order', () => {
    expect(sharedTagsBeyond(['святость', 'праведность', 'Христос'], ['Христос', 'праведность', 'святость'], ['Христос'])).toEqual(['праведность', 'святость']);
  });
});

describe('the lens in the address', () => {
  it('writes one tag as the Studies list writes its filter, and reads it back', () => {
    const params = withTagLens('tab=all', { tags: ['Христос'], match: 'any' });
    expect(params.toString()).toBe(`tab=all&tag=${encodeURIComponent('Христос')}`);
    expect(readTagLens(params)).toEqual({ tags: ['Христос'], match: 'all' });
  });

  it('carries several tags and «any» only where it matters', () => {
    const params = withTagLens('', { tags: ['Христос', 'святость'], match: 'any' });
    expect(params.getAll('tag')).toEqual(['Христос', 'святость']);
    expect(params.get('tagMatch')).toBe('any');
    expect(readTagLens(params)).toEqual({ tags: ['Христос', 'святость'], match: 'any' });
    expect(withTagLens(params, { tags: ['Христос', 'святость'], match: 'all' }).has('tagMatch')).toBe(false);
  });

  it('takes the lens off and keeps the rest of the address', () => {
    const params = withTagLens('tag=a&tag=b&tagMatch=any&search=x', null);
    expect(params.toString()).toBe('search=x');
    expect(readTagLens(params)).toBeNull();
  });

  it('reads an address without a tag, or with an empty one, as no lens', () => {
    expect(readTagLens(new URLSearchParams('tag='))).toBeNull();
    expect(readTagLens(new URLSearchParams('search=x'))).toBeNull();
  });
});

describe('noteOpening', () => {
  const longTarget = 'https://example.test/' + 'path/'.repeat(200);

  it.each([
    ['inline link', 'Read [the passage](' + longTarget + ') before Sunday.', 'Read the passage before Sunday.'],
    ['inline link with an existing shortcut', '[the passage]: https://example.test/short\n\nRead [the passage](' + longTarget + ') before Sunday.', 'Read the passage before Sunday.'],
    ['image', 'See ![the map](' + longTarget + ') for the route.', 'See the map for the route.'],
    ['HTML link', 'Read <a href="' + longTarget + '">the passage</a> before Sunday.', 'Read the passage before Sunday.'],
    ['reference link', 'Read [the passage][source] before Sunday.\n\n' + 'Later words. '.repeat(85) + '\n\n[source]: https://example.test/', 'Read the passage before Sunday.'],
  ])('keeps the visible words of %s markup whose source extends beyond the preview prefix', (_kind, source, start) => {
    expect(noteOpening(source).slice(0, start.length)).toBe(start);
  });

  it('resolves a long link label containing nested brackets across the source limit', () => {
    const source = 'Read [word [inner] ' + 'passage '.repeat(120) + '](' + longTarget + ').';
    expect(noteOpening(source)).toMatch(/^Read word \[inner\] passage/);
  });

  it('resolves an image when only its exclamation mark reaches the visible boundary', () => {
    const lead = 'x'.repeat(278) + ' ';
    expect(noteOpening(lead + '![map](' + longTarget + ')')).toBe(lead + 'm');
  });

  it.each(['![map](/doc)', '<a href="/doc">map</a>'])(
    'resolves %s when the prefix ends on its first source character',
    markup => {
      const source = 'x'.repeat(278) + ' '.repeat(521) + markup;
      expect(noteOpening(source)).toBe('x'.repeat(278) + ' m');
    },
  );

  it('preserves an escaped bracket inside a long link label', () => {
    const source = 'Read [word \\] ' + 'passage '.repeat(120) + '](/doc).';
    expect(noteOpening(source)).toMatch(/^Read word \] passage/);
  });

  it('keeps authored literals and the displayed length bound', () => {
    const opening = noteOpening('Use `[section]` literally. ' + 'Later words. '.repeat(100));
    expect(opening).toHaveLength(280);
    expect(opening).toMatch(/^Use \[section\] literally\./);
  });
});
