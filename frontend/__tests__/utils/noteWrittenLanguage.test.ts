import { noteWrittenLanguage } from '@/utils/scriptureReferenceNumbering';

// BUG-20261205-note-verse-field-edges: the key passage the cutter returns is written in the language of the note's words.
// A short Ukrainian note may carry none of the letters only Ukrainian has (і, ї, є, ґ); read by its letters alone it was
// taken for Russian, and «1Цар 3:5» was read in the Russian Bible as 1 Samuel instead of 1 Kings.
describe('noteWrittenLanguage', () => {
  const short = { title: 'Молитва Анни', content: 'Вона молилася.' };

  it('takes a Cyrillic note whose letters do not say Russian or Ukrainian in the interface language of its reader', () => {
    expect(noteWrittenLanguage(short, 'uk')).toBe('uk');
    expect(noteWrittenLanguage(short, 'ru')).toBe('ru');
  });

  it('falls back to Russian for such a note under an English interface, as before', () => {
    expect(noteWrittenLanguage(short, 'en')).toBe('ru');
    expect(noteWrittenLanguage(short)).toBe('ru');
  });

  it('lets the letters win when they do say: the interface does not relabel the note', () => {
    expect(noteWrittenLanguage({ title: 'Їжа для душі', content: 'Ще є надія' }, 'ru')).toBe('uk');
    expect(noteWrittenLanguage({ title: 'Объём', content: 'Это всё' }, 'uk')).toBe('ru');
    expect(noteWrittenLanguage({ title: 'Prayer', content: 'Hannah prayed' }, 'uk')).toBe('en');
  });

  it('reads a note with no letters as English, whatever the interface', () => {
    expect(noteWrittenLanguage({ title: '', content: '12 : 3' }, 'uk')).toBe('en');
  });
});
