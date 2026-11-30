'use client';

import { CheckIcon, ChevronRightIcon, DocumentTextIcon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { STUDIES_INPUT_SHARED_CLASSES } from '@/(pages)/(private)/studies/constants';
import { ListReadFeedback } from '@/components/ListReadFeedback';
import { Chip } from '@/components/ui/Chip';
import { useAppLocale } from '@/hooks/useAppLocale';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useModalLayer } from '@/hooks/useModalLayer';
import { formatDay } from '@/utils/appLocale';
import { noteOpening, notesWithTags, otherNotesPerTag, sharedTagsBeyond, tagsMatchingQuery, tagsToOffer, type TagLens, type TagMatch } from '@/utils/noteTagUsage';
import { studyNoteOwnName } from '@/utils/studyNoteUtils';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { NoteTagChip } from './NoteTagChip';

import type { StudyNote } from '@/models/models';
import type { ListReadState } from '@/utils/listReadState';

const SECTION_LABEL = `text-[11px] font-bold uppercase tracking-[0.06em] ${NEUTRAL_CAPTION}`;
const EAGER_OPENING_SOURCE_CHARS = 800;
const CHECK = <CheckIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;

interface NoteTagsOverviewProps {
  /** The open note, with the tags it has on screen now — an edit not yet saved included. */
  note: { id: string; tags: readonly string[] };
  /** Every note the page already holds: the counts and the list come from them, nothing is read for this window. */
  notes: readonly StudyNote[];
  /** The tag pressed to open the window, chosen from the start. */
  initialTags: readonly string[];
  /** Whether those notes are all there: a list still loading or cut short says so, as the tag catalog does. */
  readState?: ListReadState;
  onClose: () => void;
  /** A listed note opens with its arrows going through the notes these tags lead to. */
  onOpenNote: (noteId: string, lens: TagLens) => void;
}

/**
 * THE TAGS OVERVIEW — where else a note's tags are (the owner, 2026-11-30, board «Теги заметки — где ещё», variant
 * «Обзор тегов»). On the left every tag: this note's first, then the others, each with how many notes carry it; on the
 * right the notes with the chosen tags. Several tags can be chosen: the notes with all of them by default, with any of
 * them at a switch. A phone gets it as a sheet from the bottom edge with one scrolling body; from the tablet's width up
 * it stands in the middle in two columns, each scrolling on its own.
 */
export function NoteTagsOverview({ note, notes, initialTags, readState = 'ready', onClose, onOpenNote }: NoteTagsOverviewProps) {
  const { t } = useTranslation();
  const { locale, dateLocale } = useAppLocale();
  const titleId = useId();
  const rowsId = useId();
  const layer = useModalLayer({ onClose, active: true });
  const [chosen, setChosen] = useState<string[]>(() => [...new Set(initialTags)]);
  const [match, setMatch] = useState<TagMatch>('all');
  const [query, setQuery] = useState('');
  // A phone stacks the tags over the notes: every other tag open would push the notes the window is for off the screen.
  const [othersOpen, setOthersOpen] = useState(false);
  const othersShown = othersOpen || query.trim() !== '';
  const sideBySide = useMediaQuery('(min-width: 48rem)');

  const counts = useMemo(() => otherNotesPerTag(notes, note.id), [notes, note.id]);
  const offer = useMemo(() => tagsToOffer(note.tags, counts, locale), [note.tags, counts, locale]);
  const own = tagsMatchingQuery(offer.own, query);
  const otherTags = useMemo(() => {
    const retained = chosen.filter(tag => !offer.own.includes(tag) && !counts.has(tag));
    return retained.length ? [...offer.others, ...retained].sort((a, b) => a.localeCompare(b, locale)) : offer.others;
  }, [offer, chosen, counts, locale]);
  const matchingOtherTags = new Set(tagsMatchingQuery(otherTags, query));
  const others = otherTags.filter(tag => matchingOtherTags.has(tag) || chosen.includes(tag));
  const hasSelectedOther = others.some(tag => chosen.includes(tag));
  const searchInput = useRef<HTMLInputElement>(null);
  const listed = useMemo(() => notesWithTags(notes, chosen, match, note.id), [notes, chosen, match, note.id]);
  // Numbers, «only here» and «none yet» are said only from a complete read; else the read says where it stands.
  const known = readState === 'ready';
  const list = useRef<HTMLUListElement>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const [openings] = useState(() => new Map<string, { content: string; opening: string }>());
  const revealOpenings = useCallback((ids: string[]) => {
    setSeen(current => ids.every(id => current.has(id)) ? current : new Set([...current, ...ids]));
  }, []);
  useEffect(() => {
    if (!list.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      const visible: string[] = [];
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const id = entry.target.getAttribute('data-deferred-opening');
        if (id) visible.push(id);
      }
      if (visible.length) revealOpenings(visible);
    });
    list.current.querySelectorAll('[data-deferred-opening]').forEach(row => observer.observe(row));
    return () => observer.disconnect();
  }, [listed, revealOpenings]);

  // Read long notes when their rows come into view or get focus. Reuse the result
  // by its exact source, including when the collection recreates its note objects.
  const rows = useMemo(() => listed.map(item => {
    const cached = openings.get(item.id);
    let opening = cached?.content === item.content ? cached.opening : undefined;
    const ready = item.content.length <= EAGER_OPENING_SOURCE_CHARS || seen.has(item.id)
      || typeof IntersectionObserver === 'undefined';
    if (opening === undefined && ready) {
      opening = noteOpening(item.content);
      openings.set(item.id, { content: item.content, opening });
    }
    const shared = sharedTagsBeyond(item.tags, note.tags, chosen);
    const kind = item.type === 'question' ? `${t('studiesWorkspace.type.question')} · ` : '';
    return {
      id: item.id,
      title: studyNoteOwnName(item, locale) || t('bible.preview.untitled'),
      opening,
      meta: `${kind}${formatDay(item.updatedAt, dateLocale)}${shared.length ? ` · ${t('studiesWorkspace.tagOverview.alsoShared', { tags: shared.join(', ') })}` : ''}`,
    };
  }), [listed, openings, seen, note.tags, chosen, t, locale, dateLocale]);

  const toggle = (tag: string) => setChosen(current => (current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag]));
  const emptyKey = chosen.length < 2 ? 'emptyOne' : match === 'all' ? 'emptyAll' : 'emptyAny';

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      {...layer}
      className="fixed inset-0 z-[100] flex items-end justify-center overscroll-contain bg-black/50 backdrop-blur-sm md:items-center md:p-6"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800 md:h-[min(720px,calc(100dvh-6rem))] md:max-w-4xl md:rounded-2xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-gray-200 px-5 py-3 dark:border-gray-700">
          <h2 id={titleId} className="text-lg font-semibold text-gray-900 dark:text-gray-50">{t('studiesWorkspace.tags')}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain md:grid md:grid-cols-[320px_minmax(0,1fr)] md:overflow-hidden">
          <div className="border-b border-gray-200 px-4 py-3 dark:border-gray-700 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:border-b-0 md:border-r md:px-5 md:py-4">
            <div className="relative">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
              <input
                ref={searchInput}
                type="text"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder={t('studiesWorkspace.tagCatalog.searchPlaceholder')}
                aria-label={t('studiesWorkspace.tagCatalog.searchPlaceholder')}
                className={`w-full pl-10 ${STUDIES_INPUT_SHARED_CLASSES}`}
              />
            </div>

            <p className={`mt-4 ${SECTION_LABEL}`}>{t('studiesWorkspace.tagOverview.ownTags')}</p>
            {own.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {own.map(tag => (
                  <NoteTagChip key={tag} tag={tag} others={known ? counts.get(tag) ?? 0 : undefined} selected={chosen.includes(tag)} icon={chosen.includes(tag) ? CHECK : undefined} onClick={() => toggle(tag)} />
                ))}
              </div>
            ) : (
              <p className={`mt-2 text-sm ${NEUTRAL_CAPTION}`}>{t('studiesWorkspace.tagCatalog.noResults')}</p>
            )}

            {otherTags.length > 0 && (
              <>
                <div className="mt-5 flex items-center justify-between gap-2">
                  <p className={SECTION_LABEL}>{t('studiesWorkspace.tagOverview.otherTags')}</p>
                  {query.trim() === '' && offer.others.some(tag => !chosen.includes(tag)) && (
                    <button
                      type="button"
                      onClick={() => setOthersOpen(open => !open)}
                      aria-expanded={othersShown}
                      className="-my-2 inline-flex min-h-11 items-center px-1 text-sm font-medium text-emerald-700 dark:text-emerald-300 md:hidden"
                    >
                      {t(othersShown ? 'common.collapse' : 'common.expand')}
                    </button>
                  )}
                </div>
                {others.length ? (
                  <div data-testid="other-tags" className={`mt-2 flex-wrap gap-2 ${othersShown || hasSelectedOther ? 'flex' : 'hidden md:flex'}`}>
                    {others.map(tag => {
                      const selected = chosen.includes(tag);
                      const count = counts.get(tag) ?? 0;
                      const said = known ? t('studiesWorkspace.tagOverview.inNotes', { tag, count }) : undefined;
                      return (
                        <Chip
                          key={tag}
                          tone="neutral"
                          wrapLabel
                          count={known ? count : undefined}
                          selected={selected}
                          icon={selected ? CHECK : undefined}
                          className={othersShown || selected ? undefined : 'max-md:hidden'}
                          onClick={event => {
                            const remainsVisible = counts.has(tag) && matchingOtherTags.has(tag) && (othersShown || sideBySide);
                            if (selected && !remainsVisible && (event.type === 'keydown' || event.detail === 0)) {
                              searchInput.current?.focus();
                            }
                            toggle(tag);
                          }}
                          ariaLabel={said}
                          title={said}
                        >
                          {tag}
                        </Chip>
                      );
                    })}
                  </div>
                ) : (
                  <p className={`mt-2 text-sm ${NEUTRAL_CAPTION}`}>{t('studiesWorkspace.tagCatalog.noResults')}</p>
                )}
              </>
            )}
          </div>

          <div className="px-4 py-3 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:px-5 md:py-4" aria-live="polite">
            <ListReadFeedback state={readState} showIncomplete />
            {chosen.length === 0 ? (
              <p className={`py-8 text-center text-sm ${NEUTRAL_CAPTION}`}>{t('studiesWorkspace.tagOverview.choose')}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="min-w-0 break-words text-base font-semibold text-gray-900 dark:text-gray-100">
                    {chosen.map(tag => t('studiesWorkspace.tagOverview.quoted', { tag })).join(` ${t(match === 'all' ? 'studiesWorkspace.tagOverview.joinAll' : 'studiesWorkspace.tagOverview.joinAny')} `)}
                  </h3>
                  {known && <span className={`text-xs ${NEUTRAL_CAPTION}`}>{t('studiesWorkspace.tagOverview.notesCount', { count: listed.length })}</span>}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {chosen.length > 1 && (
                    <div role="group" aria-label={t('studiesWorkspace.tagOverview.matchLabel')} className="inline-flex rounded-xl border border-gray-200 p-0.5 dark:border-gray-600">
                      {(['all', 'any'] as const).map(option => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={match === option}
                          onClick={() => setMatch(option)}
                          className={`inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-semibold transition-colors ${match === option
                            ? 'bg-emerald-600 text-white dark:bg-emerald-800 dark:text-emerald-50'
                            : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-gray-100'}`}
                        >
                          {t(option === 'all' ? 'studiesWorkspace.tagOverview.matchAll' : 'studiesWorkspace.tagOverview.matchAny')}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={event => {
                      setChosen([]);
                      if (event.detail === 0) searchInput.current?.focus();
                    }}
                    className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-gray-200 px-3 text-sm text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-700"
                  >
                    <XMarkIcon className="h-4 w-4" />
                    {t('common.clearFilters')}
                  </button>
                </div>

                {listed.length === 0 && known ? (
                  <p className={`py-6 text-sm ${NEUTRAL_CAPTION}`}>{t(`studiesWorkspace.tagOverview.${emptyKey}`)}</p>
                ) : (
                  <ul ref={list} aria-live="off" className="mt-2 divide-y divide-gray-100 dark:divide-gray-700">
                    {rows.map(row => {
                      const rowId = `${rowsId}-${row.id}`;
                      const pending = row.opening === undefined;
                      return (
                        <li key={row.id} data-deferred-opening={pending ? row.id : undefined}>
                          {/* Named by its title; its opening and its date describe it — the whole body is not a button's name. */}
                          <button
                            type="button"
                            onClick={() => onOpenNote(row.id, { tags: chosen, match })}
                            onFocus={pending ? () => revealOpenings([row.id]) : undefined}
                            aria-labelledby={`${rowId}-title`}
                            aria-describedby={`${rowId}-opening ${rowId}-meta`}
                            className="flex min-h-11 w-full items-start gap-3 rounded-xl px-2 py-4 text-left transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 dark:hover:bg-gray-700/60"
                          >
                            <DocumentTextIcon className="mt-0.5 h-5 w-5 shrink-0 text-indigo-500 dark:text-indigo-400" aria-hidden="true" />
                            <span className="min-w-0 flex-1 break-words">
                              <span id={`${rowId}-title`} className="block text-sm font-semibold text-gray-900 dark:text-gray-100">{row.title}</span>
                              <span
                                id={`${rowId}-opening`}
                                data-pending={pending || undefined}
                                className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-gray-600 data-[pending=true]:min-h-[2lh] dark:text-gray-300"
                              >
                                {row.opening}
                              </span>
                              <span id={`${rowId}-meta`} className="mt-2 block text-xs text-indigo-700 dark:text-indigo-300">{row.meta}</span>
                            </span>
                            <ChevronRightIcon className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className={`pt-4 text-xs ${NEUTRAL_CAPTION}`}>{t('bible.preview.excludesCurrent')}</p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default NoteTagsOverview;
