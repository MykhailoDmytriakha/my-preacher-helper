'use client';

import { DocumentDuplicateIcon, LinkIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import { useCallback, useMemo, useState } from 'react';

import { ListReadFeedback } from '@/components/ListReadFeedback';
import hoverActions from '@/components/ui/HoverActions.module.css';
import Select from '@/components/ui/Select';
import { useAppLocale } from '@/hooks/useAppLocale';
import { useClipboard } from '@/hooks/useClipboard';
import { StudyNote, StudyNoteShareLink } from '@/models/models';
import { sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import { formatDay } from '@/utils/appLocale';
import { listReadState, type ListReadSource } from '@/utils/listReadState';
import { markdownPreviewText } from '@/utils/markdownUtils';
import { BOX_IN_CARD, CARD_SIDE } from '@/utils/phoneWidth';
import { awaitWriteOperation, type WriteOperation } from '@/utils/recoverableWrite';
import { getShareNotePath, getShareNoteUrl } from '@/utils/shareNoteUtils';
import { studyNoteOwnName } from '@/utils/studyNoteUtils';
import { NEUTRAL_CAPTION, STUDIES_ACTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

interface ShareLinksPanelProps extends ListReadSource {
  notes: StudyNote[];
  shareLinks: StudyNoteShareLink[];
  notesLoading?: boolean;
  notesError?: unknown;
  notesComplete?: boolean;
  notesChecking?: boolean;
  onCreate: (noteId: string) => WriteOperation;
  onDelete: (linkId: string) => WriteOperation;
}

const UNTITLED_NOTE = 'studiesWorkspace.untitled';
const PANEL_CLASS = `rounded-xl border border-gray-200 bg-white py-5 ${CARD_SIDE[5]} shadow-sm dark:border-gray-700 dark:bg-gray-800`;
const HEADER_CLASS = 'flex flex-col gap-4 md:flex-row md:items-center md:justify-between border-b border-gray-100 dark:border-gray-700 pb-5 mb-5';
const ACTIONS_CLASS = 'flex flex-col gap-2 sm:flex-row sm:items-stretch sm:h-10';
const ACTION_BUTTON_CLASS = `inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap ${STUDIES_ACTION}`;
const GRID_COLS_CLASS = 'md:grid-cols-[2fr_minmax(180px,1.2fr)_110px_90px_310px]';
const TABLE_HEADER_CLASS = `hidden md:grid gap-4 px-4 py-3 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 ${GRID_COLS_CLASS} items-center border-b border-gray-100 dark:border-gray-700/50`;
const ROW_CLASS = `grid grid-cols-1 gap-3 md:gap-4 ${BOX_IN_CARD[4]} py-4 text-sm text-gray-700 transition-colors border-b border-gray-50 dark:border-gray-700/50 dark:text-gray-200 ${GRID_COLS_CLASS} items-center hover:bg-gray-50/50 dark:hover:bg-gray-700/20 ${hoverActions.row}`;

/** How much of a comment's words names it beside its place. */
const COMMENT_WORDS_SHOWN = 40;

export default function ShareLinksPanel({
  notes,
  shareLinks,
  loading,
  error,
  complete,
  checking,
  notesLoading,
  notesError,
  notesComplete,
  notesChecking,
  onCreate,
  onDelete,
}: ShareLinksPanelProps) {
  const { t } = useTranslation();
  const { locale, dateLocale } = useAppLocale();
  const { isCopied, copyToClipboard } = useClipboard({ successDuration: 1500 });
  // The name its link preview gives it: its title, else its place — a comment has only its place (`studyNoteOwnName`);
  // two comments on one verse share it, so a comment adds the start of its words.
  const nameOf = (note: StudyNote) => {
    const name = studyNoteOwnName(note, locale) || t('studiesWorkspace.untitled');
    const words = note.type === 'comment' ? markdownPreviewText(note.content) : '';
    if (!words) return name;
    return `${name} — ${words.length > COMMENT_WORDS_SHOWN ? `${words.slice(0, COMMENT_WORDS_SHOWN).trimEnd()}…` : words}`;
  };

  const linkSource = { loading, error, complete, checking };
  const noteSource = { loading: notesLoading, error: notesError, complete: notesComplete, checking: notesChecking };
  const linksRead = listReadState(linkSource);
  const notesRead = listReadState(noteSource);
  const panelRead = listReadState(linkSource, noteSource);

  const [selectedNoteId, setSelectedNoteId] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<FailureWords | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const noteMap = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);
  const shareLinksByNoteId = useMemo(() => new Map(shareLinks.map((link) => [link.noteId, link])), [shareLinks]);
  const availableNotes = useMemo(
    () => notes.filter((note) => !shareLinksByNoteId.has(note.id)),
    [notes, shareLinksByNoteId]
  );
  const canCreate = linksRead === 'ready' && availableNotes.some(note => note.id === selectedNoteId);
  const sortedLinks = useMemo(
    () => [...shareLinks].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [shareLinks]
  );

  const handleCreate = useCallback(async () => {
    if (!canCreate || isCreating) return;
    try {
      setIsCreating(true);
      setWriteError(null);
      // The engine-backed capability hook reports a late refusal while this screen is mounted.
      await awaitWriteOperation(onCreate(selectedNoteId), () => undefined);
      setSelectedNoteId('');
    } catch (error) {
      /**
       * NO message here. `useStudyNoteShareLinks` owns recovery for
       * this write and reports the same refusal. Two reporters presented one refused
       * action as two failures — see docs/recoverable-writes.md.
       */
      console.error('Share link create refused:', error);
    } finally {
      setIsCreating(false);
    }
  }, [canCreate, selectedNoteId, isCreating, onCreate]);

  const handleDelete = useCallback(async (linkId: string) => {
    if (deletingId) return;
    try {
      setDeletingId(linkId);
      setWriteError(null);
      // The engine-backed capability hook reports a late refusal while this screen is mounted.
      await awaitWriteOperation(onDelete(linkId), () => undefined);
    } catch (error) {
      /**
       * NO message here — the capability hook reports this refusal and
       * carries the text. One refusal, one reporter (docs/recoverable-writes.md).
       */
      console.error('Share link write refused:', error);
    } finally {
      setDeletingId(null);
    }
  }, [deletingId, onDelete]);

  const handleCopy = useCallback((token: string) => {
    setCopiedToken(token);
    void copyToClipboard(getShareNoteUrl(token));
  }, [copyToClipboard]);

  return (
    <section className={PANEL_CLASS}>
      <div className={HEADER_CLASS}>
        <div className="flex items-start gap-3">
          <div className="mt-1 flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-900/30">
            <LinkIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="space-y-0.5">
            <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
              {t('studiesWorkspace.shareLinks.title')}
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('studiesWorkspace.shareLinks.subtitle')}
            </p>
          </div>
        </div>

        <div className={ACTIONS_CLASS}>
          <Select
            accent="emerald"
            value={selectedNoteId}
            onChange={(event) => setSelectedNoteId(event.target.value)}
            wrapperClassName="w-full sm:w-[240px]"
            disabled={linksRead !== 'ready'}
            aria-label={t('studiesWorkspace.shareLinks.selectPlaceholder')}
          >
            <option value="">{t('studiesWorkspace.shareLinks.selectPlaceholder')}</option>
            {linksRead === 'ready' && availableNotes.map((note) => (
              <option key={note.id} value={note.id}>
                {nameOf(note)}
              </option>
            ))}
          </Select>
          <button
            type="button"
            onClick={handleCreate}
            disabled={!canCreate || isCreating}
            className={ACTION_BUTTON_CLASS}
          >
            <PlusIcon className="h-4 w-4" />
            {t('studiesWorkspace.shareLinks.createButton')}
          </button>
        </div>
      </div>

      {writeError && (
        <p role="alert" className="mb-4 text-sm text-red-600 dark:text-red-300">
          {sayFailure(writeError, t)}
        </p>
      )}

      <div className="mt-4 space-y-3">
        <ListReadFeedback state={panelRead} showIncomplete />

        {linksRead === 'ready' && shareLinks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50 px-3 py-3 text-sm text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
            {t('studiesWorkspace.shareLinks.empty')}
          </div>
        ) : null}

        {shareLinks.length > 0 ? (
          <div className="space-y-2">
            <div className={TABLE_HEADER_CLASS}>
              <span className="text-left pl-1">{t('studiesWorkspace.shareLinks.noteLabel')}</span>
              <span className="text-center">{t('studiesWorkspace.shareLinks.accessLabel')}</span>
              <span className="text-center">{t('studiesWorkspace.shareLinks.createdLabel')}</span>
              <span className="text-center">{t('studiesWorkspace.shareLinks.viewsLabel')}</span>
              <span className="text-right pr-4">{t('common.actions')}</span>
            </div>
            {sortedLinks.map((link) => {
              const note = noteMap.get(link.noteId);
              const sharePath = getShareNotePath(link.token);
              return (
                <div key={link.id} className={ROW_CLASS}>
                  <div className="flex flex-col min-w-0">
                    <p className="font-semibold text-gray-900 dark:text-gray-100 truncate">
                      {note ? nameOf(note) : notesRead === 'ready' ? t(UNTITLED_NOTE) : t('common.unknown')}
                    </p>
                    <p className={`text-[11px] ${NEUTRAL_CAPTION} font-mono truncate`}>
                      {sharePath}
                    </p>
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400 md:text-center">
                    <span className="md:hidden font-semibold mr-2">{t('studiesWorkspace.shareLinks.accessLabel')}:</span>
                    {t('studiesWorkspace.shareLinks.accessValue')}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400 md:text-center">
                    <span className="md:hidden font-semibold mr-2">{t('studiesWorkspace.shareLinks.createdLabel')}:</span>
                    {formatDay(link.createdAt, dateLocale)}
                  </div>
                  <div className="text-sm font-semibold text-gray-900 dark:text-gray-100 md:text-center tabular-nums">
                    <span className="md:hidden font-semibold mr-2">{t('studiesWorkspace.shareLinks.viewsLabel')}:</span>
                    {link.viewCount}
                  </div>
                  <div className="flex items-center justify-end gap-1.5 pr-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(link.token)}
                      className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-700 shadow-sm transition hover:bg-gray-50 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white"
                      title={t('studiesWorkspace.shareLinks.copyLink')}
                    >
                      <DocumentDuplicateIcon className="h-3.5 w-3.5" />
                      <span className="hidden lg:inline">
                        {isCopied && copiedToken === link.token
                          ? t('common.copied')
                          : t('studiesWorkspace.shareLinks.copyLink')}
                      </span>
                    </button>
                    <a
                      href={sharePath}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-700 shadow-sm transition hover:bg-gray-50 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white"
                      title={t('studiesWorkspace.shareLinks.openLink')}
                    >
                      <LinkIcon className="h-3.5 w-3.5" />
                      <span className="hidden lg:inline">{t('studiesWorkspace.shareLinks.openLink')}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDelete(link.id)}
                      disabled={deletingId === link.id}
                      className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-red-100 bg-red-50/30 px-3 text-xs font-semibold text-red-600 transition hover:bg-red-50 hover:text-red-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-red-500/20 dark:border-red-900/30 dark:bg-red-900/10 dark:text-red-400 dark:hover:bg-red-900/20 ${hoverActions.actions}`}
                      title={t('studiesWorkspace.shareLinks.deleteLink')}
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                      <span className="hidden lg:inline">{t('studiesWorkspace.shareLinks.deleteLink')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}
