'use client';

import { XMarkIcon } from '@heroicons/react/24/outline';
import { useState, useRef, useEffect, KeyboardEvent, useMemo, useId } from 'react';

import Select from '@/components/ui/Select';
import { useAppLocale } from '@/hooks/useAppLocale';
import { useModalLayer } from '@/hooks/useModalLayer';
import { ScriptureReference } from '@/models/models';
import { getBooksForDropdown } from '@/utils/bibleBooks';
import { CARD_SIDE } from '@/utils/phoneWidth';
import { verseEndChapter, referenceBibleFor, referenceIn, withStoredBible } from '@/utils/scriptureReferenceNumbering';
import { STUDIES_ACTION } from '@/utils/themeColors';
import { chapterCount, verseCount } from '@/utils/versification';
import { useTranslation } from '@locales/useTranslation';


/**
 * Reference scope determines the level of specificity.
 */
// Reference scope constants to avoid duplicate strings
const REFERENCE_SCOPE_BOOK = 'book';
const REFERENCE_SCOPE_CHAPTER = 'chapter';
const REFERENCE_SCOPE_CHAPTER_RANGE = 'chapter-range';
const REFERENCE_SCOPE_VERSES = 'verses';

type ReferenceScope = typeof REFERENCE_SCOPE_BOOK | typeof REFERENCE_SCOPE_CHAPTER | typeof REFERENCE_SCOPE_CHAPTER_RANGE | typeof REFERENCE_SCOPE_VERSES;

interface ScriptureRefPickerProps {
  /** Initial reference to edit, or undefined for new entry */
  initialRef?: ScriptureReference;
  /** Called when user confirms the reference */
  onConfirm: (ref: Omit<ScriptureReference, 'id'>) => void;
  /** Called when user cancels */
  onCancel: () => void;
  /** Mode: 'add' for new reference, 'edit' for editing existing */
  mode?: 'add' | 'edit';
  /**
   * Leaves out «Entire Book»: a comment stands under a verse or a chapter heading in the reader, and a whole book
   * names no place there (case 2026-10-12-block-diagram, 3.2).
   */
  placesOnly?: boolean;
}

/**
 * Detect scope from an existing reference.
 */
function detectScope(ref?: Omit<ScriptureReference, 'id'>): ReferenceScope {
  if (!ref) return REFERENCE_SCOPE_VERSES; // Default for new refs
  if (ref.chapter === undefined) return REFERENCE_SCOPE_BOOK;
  if (ref.fromVerse !== undefined) return REFERENCE_SCOPE_VERSES;
  if (ref.toChapter !== undefined) return REFERENCE_SCOPE_CHAPTER_RANGE;
  if (ref.fromVerse === undefined) return REFERENCE_SCOPE_CHAPTER;
  return REFERENCE_SCOPE_VERSES;
}

/**
 * Modal/popover picker for selecting a Scripture reference manually.
 * Allows selecting book, chapter, and verse range with flexible scope.
 * Shows localized book names based on current language.
 */
export default function ScriptureRefPicker({
  initialRef,
  onConfirm,
  onCancel,
  mode = 'add',
  placesOnly = false,
}: ScriptureRefPickerProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);

  // The interface language decides the book names in the picker (`utils/appLocale.ts`).
  const { locale: bibleLocale } = useAppLocale();

  // Get localized book list for dropdown
  const bookList = useMemo(() => getBooksForDropdown(bibleLocale), [bibleLocale]);

  // The picker counts chapters and verses the way the person's Bible does, and the reference it
  // gives back is numbered by that Bible: Psalm 50 of the Synodal has 21 verses, Psalm 51 of the
  // King James 19.
  const bible = referenceBibleFor(bibleLocale);
  // A reference being edited is shown in the person's Bible, whichever Bible it was written in.
  // Each field named by its label for a screen reader: the label says «Книга», the select is the book.
  const fieldId = useId();
  const [shown] = useState(() => (initialRef ? referenceIn(withStoredBible(initialRef, bibleLocale), bible) : undefined));

  // Reference scope state
  const [scope, setScope] = useState<ReferenceScope>(() => {
    const detected = detectScope(shown);
    return placesOnly && detected === REFERENCE_SCOPE_BOOK ? REFERENCE_SCOPE_CHAPTER : detected;
  });

  const [book, setBook] = useState(shown?.book || 'Genesis');
  const [chapter, setChapter] = useState(shown?.chapter || 1);
  const [toChapter, setToChapter] = useState(shown?.toChapter || 1);
  const [endChapter, setEndChapter] = useState(shown ? verseEndChapter(shown) ?? 1 : 1);
  const [fromVerse, setFromVerse] = useState(shown?.fromVerse || 1);
  const [toVerse, setToVerse] = useState<number | ''>(shown?.toVerse || '');
  // Whether the person changed anything. Only their own choices count: the effects below also set
  // these fields (a chapter range below its start, a verse past the chapter's end), and that is not
  // a change of theirs.
  const [touched, setTouched] = useState(false);

  // Get max chapters for current book
  const maxChapters = useMemo(() => chapterCount(bible, book), [bible, book]);

  // Generate chapter options
  const chapterOptions = useMemo(() => {
    return Array.from({ length: maxChapters }, (_, i) => i + 1);
  }, [maxChapters]);

  // Get max verses for current book and chapter (dynamic based on selection)
  const maxVerses = useMemo(() => verseCount(bible, book, chapter), [bible, book, chapter]);
  const endMaxVerses = useMemo(() => verseCount(bible, book, endChapter), [bible, book, endChapter]);
  const endVerseOptions = useMemo(() => Array.from({ length: endMaxVerses }, (_, i) => i + 1), [endMaxVerses]);

  // Generate verse options (1 to maxVerses for current chapter)
  const verseOptions = useMemo(() => {
    return Array.from({ length: maxVerses }, (_, i) => i + 1);
  }, [maxVerses]);

  // Reset chapter if it exceeds max when book changes
  useEffect(() => {
    if (chapter > maxChapters) {
      setChapter(1);
    }
    if (toChapter > maxChapters) {
      setToChapter(1);
    }
    if (endChapter > maxChapters || endChapter < chapter) setEndChapter(chapter <= maxChapters ? chapter : 1);
  }, [book, maxChapters, chapter, toChapter, endChapter]);

  // Each endpoint is counted in its own chapter.
  useEffect(() => {
    if (fromVerse > maxVerses) {
      setFromVerse(1);
    }
    if (toVerse !== '' && (toVerse > endMaxVerses || (endChapter === chapter && toVerse < fromVerse))) setToVerse('');
  }, [book, chapter, endChapter, maxVerses, endMaxVerses, fromVerse, toVerse]);

  // Ensure toChapter >= chapter for chapter ranges
  useEffect(() => {
    if (scope === REFERENCE_SCOPE_CHAPTER_RANGE && toChapter < chapter) {
      setToChapter(chapter);
    }
  }, [scope, chapter, toChapter]);

  // Focus first input on mount
  useEffect(() => {
    const firstInput = containerRef.current?.querySelector('select');
    firstInput?.focus();
  }, []);

  // Handle click outside to cancel
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onCancel();
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onCancel]);


  /*
   * Escape and the page lock come from the shared rule. The hand-rolled lock this replaced
   * wrote an empty overflow onto the body when it closed, releasing any window still open
   * behind it.
   */
  const layer = useModalLayer({ onClose: onCancel });

  const handleConfirm = () => {
    // Keep an unchanged reference in its original Bible. Contiguous cross-chapter endpoints fit
    // this picker, but separated runs (King James Romans 16 mapped to Synodal chapters 14 and 16)
    // do not fit one selection. Effects that straighten fields are not the person's choices.
    if (initialRef && !touched) {
      const { id: _id, ...asWritten } = initialRef;
      onConfirm(asWritten);
      return;
    }

    if (!isValid) return;
    const ref: Omit<ScriptureReference, 'id'> = { bible, book };

    if (scope === REFERENCE_SCOPE_BOOK) {
      // Book-only reference
      // ref stays as { book }
    } else if (scope === REFERENCE_SCOPE_CHAPTER) {
      // Single chapter reference
      ref.chapter = chapter;
    } else if (scope === REFERENCE_SCOPE_CHAPTER_RANGE) {
      // Chapter range
      ref.chapter = chapter;
      if (toChapter > chapter) {
        ref.toChapter = toChapter;
      }
    } else {
      // Verse or verse range
      ref.chapter = chapter;
      ref.fromVerse = fromVerse;
      if (toVerse !== '' && (endChapter > chapter || toVerse >= fromVerse)) {
        ref.toVerse = toVerse;
        if (endChapter > chapter) {
          ref.endChapter = endChapter;
        }
      }
    }

    onConfirm(ref);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleConfirm();
    }
  };

  // Validation based on scope
  const isValid = useMemo(() => {
    if (!book) return false;
    if (scope === REFERENCE_SCOPE_BOOK) return true;
    if (scope === REFERENCE_SCOPE_CHAPTER) return chapter > 0 && chapter <= maxChapters;
    if (scope === REFERENCE_SCOPE_CHAPTER_RANGE) {
      return chapter > 0 && chapter <= maxChapters && toChapter >= chapter && toChapter <= maxChapters;
    }
    // verses scope
    return chapter > 0 && chapter <= maxChapters && fromVerse > 0 && fromVerse <= maxVerses
      && endChapter >= chapter && endChapter <= maxChapters
      && (endChapter === chapter || (toVerse !== '' && toVerse > 0 && toVerse <= endMaxVerses));
  }, [book, scope, chapter, toChapter, endChapter, maxChapters, fromVerse, maxVerses, toVerse, endMaxVerses]);

  // Scope labels for UI
  const scopeLabels: Record<ReferenceScope, string> = {
    [REFERENCE_SCOPE_BOOK]: t('studiesWorkspace.scopeBook') || 'Entire Book',
    [REFERENCE_SCOPE_CHAPTER]: t('studiesWorkspace.scopeChapter') || 'Chapter',
    [REFERENCE_SCOPE_CHAPTER_RANGE]: t('studiesWorkspace.scopeChapterRange') || 'Chapter Range',
    [REFERENCE_SCOPE_VERSES]: t('studiesWorkspace.scopeVerses') || 'Verse(s)',
  };

  return (
    <div {...layer} className="fixed inset-0 z-50 flex items-center justify-center overscroll-contain">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onCancel} />

      {/* Modal */}
      <div
        ref={containerRef}
        className={`relative z-10 w-full max-w-md mx-4 rounded-2xl border border-gray-200 bg-white py-5 ${CARD_SIDE[5]} shadow-2xl dark:border-gray-700 dark:bg-gray-800`}
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'edit' ? t('studiesWorkspace.editReference') : t('studiesWorkspace.addReference')}
      >
        {/* Header */}
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
            {mode === 'edit' ? t('studiesWorkspace.editReference') : t('studiesWorkspace.addReference')}
          </h3>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-700"
            aria-label={t('common.cancel')}
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        {/* Form */}
        <div className="space-y-3">
          {/* Scope selector */}
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400">
              {t('studiesWorkspace.referenceScope') || 'Reference Type'}
            </label>
            <div className="flex flex-wrap gap-1">
              {([REFERENCE_SCOPE_BOOK, REFERENCE_SCOPE_CHAPTER, REFERENCE_SCOPE_CHAPTER_RANGE, REFERENCE_SCOPE_VERSES] as ReferenceScope[]).filter((s) => !(placesOnly && s === REFERENCE_SCOPE_BOOK)).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => { if (s !== scope) { setTouched(true); setScope(s); } }}
                  className={`px-2 py-1 text-xs rounded-md transition-colors ${scope === s
                    ? 'bg-emerald-700 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                    }`}
                >
                  {scopeLabels[s]}
                </button>
              ))}
            </div>
          </div>

          {/* Book selector */}
          <div>
            <label htmlFor={`${fieldId}-book`} className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400">
              {t('studiesWorkspace.book')}
            </label>
            <Select
                  id={`${fieldId}-book`}
              size="sm"
              accent="emerald"
              value={book}
              onChange={(e) => { setTouched(true); setBook(e.target.value); }}
              onKeyDown={handleKeyDown}
            >
              {bookList.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </div>

          {/* Chapter selector - shown for chapter, chapter-range, and verses scopes */}
          {scope !== REFERENCE_SCOPE_BOOK && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={`${fieldId}-chapter`} className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400">
                  {scope === REFERENCE_SCOPE_CHAPTER_RANGE
                    ? (t('studiesWorkspace.fromChapter') || 'From Chapter')
                    : t('studiesWorkspace.chapter')
                  }
                </label>
                <Select
                  id={`${fieldId}-chapter`}
              size="sm"
              accent="emerald"
                  value={chapter}
                  onChange={(e) => {
                    setTouched(true);
                    const next = Number(e.target.value);
                    if (endChapter === chapter) setEndChapter(next);
                    setChapter(next);
                  }}
                  onKeyDown={handleKeyDown}
                >
                  {chapterOptions.map((ch) => (
                    <option key={ch} value={ch}>
                      {ch}
                    </option>
                  ))}
                </Select>
              </div>

              {/* The last chapter of a whole-chapter range or a verse run. */}
              {(scope === REFERENCE_SCOPE_CHAPTER_RANGE || scope === REFERENCE_SCOPE_VERSES) && (
                <div>
                  <label htmlFor={`${fieldId}-to-chapter`} className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400">
                    {t('studiesWorkspace.toChapter') || 'To Chapter'}
                  </label>
                  <Select
                  id={`${fieldId}-to-chapter`}
              size="sm"
              accent="emerald"
                    aria-label={t('studiesWorkspace.toChapter')}
                    value={scope === REFERENCE_SCOPE_VERSES ? endChapter : toChapter}
                    onChange={(e) => {
                      setTouched(true);
                      if (scope === REFERENCE_SCOPE_VERSES) setEndChapter(Number(e.target.value));
                      else setToChapter(Number(e.target.value));
                    }}
                    onKeyDown={handleKeyDown}
                  >
                    {chapterOptions.filter((ch) => ch >= chapter).map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
          )}

          {/* Verse selectors - only for verses scope */}
          {scope === REFERENCE_SCOPE_VERSES && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={`${fieldId}-from-verse`} className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400">
                  {t('studiesWorkspace.from')}
                </label>
                <Select
                  id={`${fieldId}-from-verse`}
              size="sm"
              accent="emerald"
                  value={fromVerse}
                  onChange={(e) => { setTouched(true); setFromVerse(Number(e.target.value)); }}
                  onKeyDown={handleKeyDown}
                >
                  {verseOptions.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label htmlFor={`${fieldId}-to-verse`} className="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-400">
                  {t('studiesWorkspace.to')}
                </label>
                <Select
                  id={`${fieldId}-to-verse`}
              size="sm"
              accent="emerald"
                  value={toVerse === '' ? '' : toVerse}
                  onChange={(e) => { setTouched(true); setToVerse(e.target.value === '' ? '' : Number(e.target.value)); }}
                  onKeyDown={handleKeyDown}
                >
                  <option value="">—</option>
                  {endVerseOptions.filter((v) => endChapter > chapter || v >= fromVerse).map((v) => (
                    <option key={v} value={v}>
                      {endChapter > chapter ? `${endChapter}:${v}` : v}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!isValid}
            className={`rounded-md px-3 py-1.5 text-sm font-semibold shadow-sm disabled:cursor-not-allowed disabled:opacity-50 ${STUDIES_ACTION}`}
          >
            {mode === 'edit' ? t('common.save') : t('studiesWorkspace.addReferenceShort')}
          </button>
        </div>
      </div>
    </div>
  );
}
