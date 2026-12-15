'use client';

import { BookmarkIcon, CheckIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { readTranslation } from '@/components/bible/translation';
import { copyNamesOf } from '@/components/bible/verseCopy/useVerseCopy';
import { SermonScripturePicker, type PutPlace } from '@/components/sermon/SermonScripturePicker';
import { useAppLocale } from '@/hooks/useAppLocale';
import { getLocalizedBookName } from '@/utils/bibleBooks';
import { leadingReference } from '@/utils/bibleLink';
import { BIBLES } from '@/utils/bibles';
import { fetchBookText, type BookText } from '@/utils/bibleText';
import { matchesSearch, notePlacesBySection, searchWords } from '@/utils/notePlaces';
import { namesVerses, passageLine, placeAsWritten, quotePassage, type PassageSelection } from '@/utils/passageQuote';
import { placeShown } from '@/utils/placeText';
import { formatScriptureReference } from '@/utils/scriptureReference';
import { sameScriptureReference, versesHeldIn } from '@/utils/scriptureReferenceNumbering';
import { useTranslation } from '@locales/useTranslation';

import { GrowingField } from './GrowingField';

import type { ScriptureReference } from '@/models/models';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

/**
 * Where the verse in the field came from. `none` — empty, the cut's key passage will be taken; `search` —
 * typed into the empty field and not picked (it stays the value, the W3C combobox way; a single place is
 * quoted when the sermon is made); `place` — picked from the note or the Bible; `typed` — edited by hand.
 */
export type VerseSource = 'none' | 'search' | 'place' | 'typed';

type Option =
  | { key: string; kind: 'note'; ref: ScriptureReference; heading: string | null; name: string; start: string }
  | { key: string; kind: 'written'; ref: ScriptureRefShape; name: string };

type Shown = { heading: string | null; unwritten: boolean; options: Option[] };
type ChosenNotePlace = { key: string; heading: string | null; quotedVerses?: number };

/**
 * A paste longer than a search, or one that quotes, is a verse's words, not a search: the field turns into
 * the growing text box at once, so a pasted verse wraps and its beginning stays in sight (the defect
 * `GrowingField` fixed for this dialog). Typing stays a search.
 */
const PASTED_TEXT_LENGTH = 40;
const isPastedVerse = (text: string) => text.length > PASTED_TEXT_LENGTH || /["«»“”„]/u.test(text);

/**
 * THE SERMON'S VERSE, CHOSEN FROM THE NOTE'S PLACES (owner's pick «Г · А и В вместе» on the canvas
 * https://claude.ai/artifact/3m1MFvTWo3GeSxDSKfdJQH, 2026-12-05; case 2026-12-05-stih-propovedi-iz-zametki).
 *
 * Empty, the field is a search: a press in it, or «Места заметки · N» under it, opens the note's places
 * under it by the note's sections, each with the start of its verse; typing narrows them by place, book or
 * the verse's words, from a word's start. A place picked lands as the place with all its words — the
 * Bible's «Копировать» — and then the field is that text, to trim by hand; changing it opens the list with
 * its own search, so the chosen text stays in sight. A place typed that the note lacks is offered from the
 * Bible, and «Выбрать из Библии» is the plain «Новая проповедь»'s own window. A chapter is written as a
 * reference: a whole chapter's words do not belong in one field.
 */
export function NoteVerseField({ id, refs, noteContent, value, source, onChange, onPendingChange, disabled = false, fieldClassName }: {
  id: string;
  refs: ScriptureReference[];
  /** The note's saved text: where each place sits decides its section. */
  noteContent: string;
  value: string;
  source: VerseSource;
  onChange: (value: string, source: VerseSource, retry?: PassageSelection) => void;
  /** A picked place's words are on their way: the dialog does not make the sermon until they land. */
  onPendingChange?: (pending: boolean) => void;
  disabled?: boolean;
  fieldClassName: string;
}) {
  const { t, language } = useTranslation();
  const { locale } = useAppLocale();
  const bible = useMemo(() => readTranslation(locale), [locale]);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const focusAfterSwitch = useRef<'start' | 'preserve' | null>(null);
  const [open, setOpen] = useState(false);
  const [panelQuery, setPanelQuery] = useState('');
  /**
   * The place the arrows stand on, by its key — not its row number: rows arrive as books load, and a number would
   * move the highlight to another place under the person's finger. None when the list opens (W3C).
   */
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [texts, setTexts] = useState<Record<string, BookText | null>>({});
  const [chosen, setChosen] = useState<ChosenNotePlace | null>(null);
  const picking = useRef<symbol | null>(null);
  const requested = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const searchMode = source === 'none' || source === 'search';
  useLayoutEffect(() => {
    const position = focusAfterSwitch.current;
    if (!position) return;
    focusAfterSwitch.current = null;
    const field = searchMode ? inputRef.current : textRef.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    // A newly placed quote opens at its citation. Returning from the list keeps the existing selection.
    if (position === 'start') {
      field.setSelectionRange(0, 0);
      field.scrollTop = 0;
    }
  }, [searchMode, focusTick]);
  const refocus = (position: 'start' | 'preserve') => {
    focusAfterSwitch.current = position;
    setFocusTick((tick) => tick + 1);
  };
  const query = searchMode ? value : panelQuery;
  const groups = useMemo(() => notePlacesBySection(noteContent, refs, locale), [noteContent, refs, locale]);
  const total = refs.length;

  // The verses' words are fetched once the places are first shown, a book at a time; a book that does not
  // come (offline, never opened) leaves its places by name alone.
  useEffect(() => {
    if (!open) return;
    for (const book of new Set(refs.map((ref) => ref.book))) {
      const key = `${bible}:${book}`;
      if (requested.current.has(key)) continue;
      requested.current.add(key);
      fetchBookText(book, bible)
        .then((text) => { if (alive.current) setTexts((held) => ({ ...held, [key]: text })); })
        // A book that did not come is asked again the next time the list opens.
        .catch(() => { requested.current.delete(key); if (alive.current) setTexts((held) => ({ ...held, [key]: null })); });
    }
  }, [open, refs, bible]);

  const shown = useMemo<Shown[]>(() => groups.flatMap((group) => {
    const options = group.places.flatMap(({ ref: stored, heading }, index): Option[] => {
      const ref = placeAsWritten(stored);
      const { name, verses } = placeShown(ref, bible, { text: texts[`${bible}:${ref.book}`] ?? undefined, locale });
      const words = verses.map((verse) => verse.words).join(' ');
      // Found by the name the note wrote too: «Пс 50:12» of a Synodal note shown as «Ps.51:10» in the reader's Bible.
      const ownBible = ref.bible && ref.bible !== bible ? ref.bible : null;
      const ownName = ownBible
        ? `${formatScriptureReference(ref, { locale: BIBLES[ownBible].language, style: 'short', bible: ownBible })} ${getLocalizedBookName(ref.book, BIBLES[ownBible].language)}`
        : '';
      if (!matchesSearch(searchWords(`${name} ${ownName} ${getLocalizedBookName(ref.book, locale)} ${words}`), query)) return [];
      // A chapter's place shows no words: its first verse is not what it means.
      return [{ key: `${ref.id ?? ''}:${index}:${name}`, kind: 'note', ref, heading, name, start: namesVerses(ref) ? verses[0]?.words ?? '' : '' }];
    });
    return options.length ? [{ heading: group.heading, unwritten: Boolean(group.unwritten), options }] : [];
  }), [groups, bible, texts, locale, query]);

  const found = shown.reduce((sum, group) => sum + group.options.length, 0);
  const written = useMemo<Option | null>(() => {
    const typed = query.trim();
    const opening = typed ? leadingReference(typed, { locale }) : null;
    if (!opening || typed.slice(opening.end).trim()) return null;
    const ref = opening.reference;
    // Offered «in full» only where it can be: a place of verses the Bible has — not «Ин 3:40», not a whole chapter.
    if (!namesVerses(ref) || !versesHeldIn(ref, bible).length) return null;
    // Against every place of the note, not the ones the search kept: a place the note has is never offered as foreign.
    const inNote = groups.some((group) => group.places.some((place) => sameScriptureReference(placeAsWritten(place.ref), ref)));
    return inNote ? null : { key: 'written', kind: 'written', ref, name: typed.slice(0, opening.end) };
  }, [query, locale, groups, bible]);
  const options = useMemo(() => [...shown.flatMap((group) => group.options), ...(written ? [written] : [])], [shown, written]);
  const activeOption = open && activeKey ? options.find((option) => option.key === activeKey) : undefined;

  // The list shows where the person stands: the chosen place when it opens to change it, then the arrows.
  const chosenKey = chosen?.key;
  useEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    const target = list.querySelector<HTMLElement>(activeOption ? '[aria-selected="true"]' : '[data-chosen="true"]');
    if (!target) return;
    // Measured against the list itself: an option's offsetTop counts from whatever ancestor is positioned.
    const header = target.parentElement?.querySelector<HTMLElement>('[role="presentation"]')?.offsetHeight ?? 0;
    const top = target.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const bottom = top + target.offsetHeight;
    if (top - header < list.scrollTop) list.scrollTop = top - header;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [open, activeOption, chosenKey]);

  /** Any later act of the person — typing, a paste, closing, another pick — drops a pick still on its way. */
  const dropPick = () => {
    if (!picking.current) return;
    picking.current = null;
    onPendingChange?.(false);
  };

  const pick = async (option: Option) => {
    // While the sermon is being made the field is shut: a pick then would land after the run took the field.
    if (disabled) return;
    const request = Symbol();
    picking.current = request;
    onPendingChange?.(true);
    const names = copyNamesOf(bible, option.ref.book, language, t);
    const namesAQuote = namesVerses(option.ref);
    const quote = namesAQuote
      ? await quotePassage(option.ref, bible, names)
      : { text: passageLine(option.ref, bible, names) ?? option.name, quoted: true };
    if (picking.current !== request || !alive.current) return;
    picking.current = null;
    onPendingChange?.(false);
    if (!quote) return;
    refocus(quote.quoted ? 'start' : 'preserve');
    // A converted passage may have several parts. Keep the selection even if only its addresses are shown.
    onChange(quote.text, quote.quoted ? 'place' : 'search', quote.quoted ? undefined : { reference: option.ref, bible });
    setChosen(option.kind === 'note' ? {
      key: option.key, heading: option.heading,
      quotedVerses: namesAQuote ? versesHeldIn(option.ref, bible).length : undefined,
    } : null);
    setOpen(false);
    setPanelQuery('');
    if (!quote.quoted) toast.info(t('addSermon.referenceOnly'));
  };

  const close = () => {
    dropPick();
    setOpen(false);
    setPanelQuery('');
    setActiveKey(null);
  };

  // The run of «Создать» shuts the field: an open list goes with it.
  useEffect(() => {
    if (disabled && open) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- closes on the switch to disabled only
  }, [disabled]);

  /** The W3C combobox keys: arrows walk the places, Enter takes one, Escape closes the list (not the window). */
  const onKeys = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) { setOpen(true); setActiveKey(options[0]?.key ?? null); return; }
      setActiveKey(stepThrough(options, activeOption, event.key === 'ArrowDown' ? 1 : -1)?.key ?? null);
    } else if (event.key === 'Enter' && (open || !searchMode)) {
      // With the list open Enter takes the place the arrows stand on, or only closes the list: it never makes
      // the sermon from a half-typed search. The search of the change list never makes it at all.
      event.preventDefault();
      if (activeOption) void pick(activeOption);
      else if (searchMode) close();
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      if (!searchMode) refocus('preserve');
    }
  };

  const optionId = (option: Option) => `${listId}-${options.indexOf(option)}`;
  const comboProps = {
    role: 'combobox' as const,
    'aria-expanded': open,
    'aria-controls': listId,
    'aria-autocomplete': 'list' as const,
    'aria-activedescendant': activeOption ? optionId(activeOption) : undefined,
    autoComplete: 'off',
    onKeyDown: onKeys,
    disabled,
  };

  const hint = verseHint(source, open, chosen, t);

  // The picker is drawn under the field or in the open list of places: what it put in outlives the move.
  const putPlace = useState<PutPlace | null>(null);
  const bibleButton = (
    <SermonScripturePicker disabled={disabled} current={value} memory={putPlace} onPick={(verse, retry) => { close(); refocus('start'); onChange(verse, 'place', retry); setChosen(null); }} />
  );
  const placesLabel = open
    ? t('studiesWorkspace.createSermon.verseField.collapse')
    : t('studiesWorkspace.createSermon.verseField.placesButton', { count: total });

  return (
    <div>
      {searchMode ? (
        <div className="relative mt-1.5">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-gray-400" aria-hidden="true" />
          <input
            ref={inputRef}
            id={id}
            type="text"
            value={value}
            placeholder={t('studiesWorkspace.createSermon.verseField.searchPlaceholder')}
            onFocus={() => { if (total) setOpen(true); }}
            onPaste={(event) => {
              const field = event.currentTarget;
              const pasted = event.clipboardData.getData('text');
              const next = `${field.value.slice(0, field.selectionStart ?? field.value.length)}${pasted}${field.value.slice(field.selectionEnd ?? field.value.length)}`
                .replace(/[\r\n]+/g, ' ');
              if (!isPastedVerse(next)) return;
              event.preventDefault();
              refocus('start');
              close();
              onChange(next, 'typed');
            }}
            onChange={(event) => {
              const next = event.target.value.replace(/[\r\n]+/g, ' ');
              dropPick();
              onChange(next, next.trim() ? 'search' : 'none');
              setActiveKey(null);
              if (total || next.trim()) setOpen(true);
            }}
            className={`${fieldClassName} pl-10`}
            {...comboProps}
          />
        </div>
      ) : (
        <GrowingField
          id={id}
          fieldRef={textRef}
          value={value}
          onChange={(next) => {
            dropPick();
            if (!next.trim()) refocus('preserve');
            onChange(next, next.trim() ? 'typed' : 'none');
            setChosen(null);
          }}
          disabled={disabled}
          className={`mt-1.5 ${fieldClassName}`}
        />
      )}

      {hint && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400" data-testid="note-verse-hint">{hint}</p>}

      {!(open && searchMode) && (
        <div className="mt-1 flex flex-wrap items-center gap-x-1">
          {total > 0 && (
            <button
              type="button"
              disabled={disabled}
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => {
                if (open) { close(); return; }
                setOpen(true);
                setActiveKey(null);
                if (searchMode) inputRef.current?.focus();
              }}
              className="mt-1 inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
            >
              <BookmarkIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {placesLabel}
            </button>
          )}
          {bibleButton}
        </div>
      )}

      {open && (
        <div className="mt-1 overflow-hidden rounded-xl border border-gray-200 bg-gray-50/60 dark:border-gray-700 dark:bg-gray-950/40" data-testid="note-verse-places">
          {searchMode ? (
            <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-0.5 dark:border-gray-800">
              <span className="min-w-0 flex-1 text-xs text-gray-500 dark:text-gray-400">
                {query.trim()
                  ? t('studiesWorkspace.createSermon.verseField.found', { count: found, total })
                  : t('studiesWorkspace.createSermon.verseField.listHead', { total })}
              </span>
              {bibleButton}
              <button type="button" onClick={close} className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800">
                {t('studiesWorkspace.createSermon.verseField.close')}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-1.5 dark:border-gray-800">
              <MagnifyingGlassIcon className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
              <input
                type="search"
                value={panelQuery}
                autoFocus
                aria-label={t('studiesWorkspace.createSermon.verseField.panelLabel')}
                placeholder={t('studiesWorkspace.createSermon.verseField.panelPlaceholder')}
                onChange={(event) => { dropPick(); setPanelQuery(event.target.value); setActiveKey(null); }}
                className="min-h-9 min-w-0 flex-1 bg-transparent text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none dark:text-gray-100 dark:placeholder:text-gray-500"
                {...comboProps}
              />
              <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                {t('studiesWorkspace.createSermon.verseField.foundShort', { count: query.trim() ? found : total, total })}
              </span>
            </div>
          )}
          <div ref={listRef} id={listId} role="listbox" aria-label={t('studiesWorkspace.createSermon.verseField.listLabel')} className="max-h-80 overflow-y-auto">
            {shown.map((group, groupIndex) => {
              const headingId = `${listId}-g${groupIndex}`;
              const heading = group.unwritten
                ? t('studiesWorkspace.createSermon.verseField.unwritten')
                : group.heading ?? t('studiesWorkspace.createSermon.verseField.opening');
              return (
                <div key={headingId} role="group" aria-labelledby={headingId}>
                  <p id={headingId} role="presentation" className="sticky top-0 z-10 border-b border-gray-200/60 bg-gray-100 px-3 pb-1.5 pt-2 text-xs font-semibold text-gray-600 dark:border-gray-800/60 dark:bg-gray-900 dark:text-gray-400">
                    {heading}
                  </p>
                  {group.options.map((option) => (
                    <PlaceRow key={option.key} option={option} id={optionId(option)} active={option === activeOption}
                      chosen={!searchMode && chosen?.key === option.key} onPick={pick} />
                  ))}
                </div>
              );
            })}
            {found === 0 && (
              <p className="px-3 pb-2 pt-4 text-sm text-gray-500 dark:text-gray-400">
                {written ? t('studiesWorkspace.createSermon.verseField.noneFoundPlace') : t('studiesWorkspace.createSermon.verseField.noneFound')}
              </p>
            )}
            {written && <PlaceRow option={written} id={optionId(written)} active={written === activeOption} chosen={false} onPick={pick} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** The option an arrow lands on: the first or the last from none, round the ends. */
function stepThrough(options: readonly Option[], from: Option | undefined, step: 1 | -1): Option | undefined {
  if (!options.length) return undefined;
  const at = from ? options.indexOf(from) : -1;
  if (at < 0) return options[step > 0 ? 0 : options.length - 1];
  return options[(at + step + options.length) % options.length];
}

/** The line under the field: what lands in the sermon if nothing more is done. */
function verseHint(
  source: VerseSource,
  open: boolean,
  chosen: ChosenNotePlace | null,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null {
  const key = 'studiesWorkspace.createSermon.verseField';
  if (source === 'none') return open ? null : t(`${key}.hintEmpty`);
  if (source === 'search') return open ? null : t(`${key}.hintTyped`);
  if (source === 'typed') return t(`${key}.hintEdited`);
  if (!chosen) return null;
  const from = chosen.heading ? t(`${key}.hintFromNote`, { section: chosen.heading }) : t(`${key}.hintFromNoteNoSection`);
  if (chosen.quotedVerses === undefined) return `${from} · ${t(`${key}.hintChapterReference`)}`;
  if (chosen.quotedVerses < 8) return from;
  return `${from} · ${t(`${key}.hintLong`, { verses: t(`${key}.verses`, { count: chosen.quotedVerses }) })}`;
}

function PlaceRow({ option, id, active, chosen, onPick }: {
  option: Option; id: string; active: boolean; chosen: boolean; onPick: (option: Option) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-chosen={chosen || undefined}
      // The field keeps the focus: the press picks, the typing goes on where it was.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(option)}
      className={`flex min-h-11 w-full cursor-pointer items-center gap-3 px-3 py-1.5 text-left text-sm transition-colors hover:bg-gray-100 dark:hover:bg-gray-800 ${active || chosen ? 'bg-blue-50 dark:bg-blue-950/50' : ''}`}
    >
      {option.kind === 'note' ? (
        <>
          <span className="w-[6.75rem] shrink-0 font-semibold text-gray-900 dark:text-gray-100">{option.name}</span>
          <span className="min-w-0 flex-1 truncate text-gray-500 dark:text-gray-400">{option.start}</span>
          {chosen && <CheckIcon className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-300" aria-hidden="true" />}
        </>
      ) : (
        <span className="min-w-0 flex-1 text-gray-700 dark:text-gray-300">
          <span className="font-semibold text-gray-900 dark:text-gray-100">{option.name}</span>{' '}
          {t('studiesWorkspace.createSermon.verseField.takeFromBible')}
        </span>
      )}
    </div>
  );
}
