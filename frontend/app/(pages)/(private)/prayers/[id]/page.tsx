'use client';

import {
  ArrowLeftIcon,
  CheckCircleIcon,
  ClockIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  XCircleIcon,
} from '@heroicons/react/24/outline';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { ScriptureLinksInWindow } from '@/components/bible/VerseWindow';
import HighlightedText from '@/components/HighlightedText';
import AddUpdateModal from '@/components/prayer/AddUpdateModal';
import CreatePrayerModal, { type PrayerFormPayload } from '@/components/prayer/CreatePrayerModal';
import MarkAnsweredModal from '@/components/prayer/MarkAnsweredModal';
import PrayerStatusBadge from '@/components/prayer/PrayerStatusBadge';
import { RecordUnavailable } from '@/components/RecordUnavailable';
import { SaveConflictBanner } from '@/components/SaveConflictBanner';
import { Chip } from '@/components/ui/Chip';
import { DocumentFieldHistory } from '@/components/ui/DocumentFieldHistory';
import { DocumentMetadataHistory } from '@/components/ui/DocumentMetadataHistory';
import { TagHistory } from '@/components/ui/TagHistory';
import UnreadableConflictDrafts from '@/components/UnreadableConflictDrafts';
import { useAppLocale } from '@/hooks/useAppLocale';
import { usePrayerDetail } from '@/hooks/usePrayerDetail';
import { usePrayerRequests } from '@/hooks/usePrayerRequests';
import { useRouteId } from '@/hooks/useRouteId';
import { useWayInOnce } from '@/hooks/useWayInOnce';
import { PrayerRequest, PrayerStatus } from '@/models/models';
import { useAuth } from '@/providers/AuthProvider';
import { PRAYER_CORE_AGGREGATE, PRAYER_STATUS_AGGREGATE } from '@/services/prayerRequests.client';
import { formatDay, formatDayTime, textLanguage } from '@/utils/appLocale';
import { formatDateTimeForLocale } from '@/utils/dateFormatter';
import { CARD_SIDE, PAGE_SIDE } from '@/utils/phoneWidth';
import {
  announceIfPersisted,
  awaitWriteOperation,
  refusedWrite,
  skippedWrite,
} from '@/utils/recoverableWrite';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import type { PrayerTitleSeen } from '@/data-engine/documentFieldAction';
import type { DocumentTagOpening } from '@/data-engine/documentTagCapture';
import type { DocumentTagHistoryPage } from '@/data-engine/documentTagMembership';
import type { PrayerStatusField, PrayerStatusOpening } from '@/data-engine/prayerStatusAction';
import type { PrayerTextOpening } from '@/data-engine/prayerTextAction';

import '@locales/i18n';

const PRAYER_FOCUS_TYPES = new Set(['title', 'description', 'answer', 'tags']);

export default function PrayerDetailPage() {
  const { t, language } = useTranslation();
  const { dateLocale } = useAppLocale();
  const id = useRouteId();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const {
    loading,
    updatePrayer,
    observeTitle,
    observeText,
    observeTagBasis,
    observeStatus,
    restoreStatusField,
    deletePrayer,
    addUpdate,
    setStatus,
    saveConflict,
    saveConflictChoices,
    statusConflictChoices,
    resolvingConflict,
    keepMineOnConflict,
    takeTheirsOnConflict,
    statusConflict,
    keepMineOnStatusConflict,
    takeTheirsOnStatusConflict,
    discardDialog,
  } =
    // The id makes a refused save durable — see usePrayerRequests.
    usePrayerRequests(user?.uid ?? null, typeof id === 'string' ? id : null);

  // Content and presence come from the same engine collection. An unread row is
  // unknown; only a complete successful server answer can establish absence.
  const { prayer: livePrayer, isLoading: detailLoading, presence, refresh } = usePrayerDetail(
    typeof id === 'string' ? id : '',
    user?.uid
  );

  const [showEdit, setShowEdit] = useState(false);
  /**
   * The revision the edit form OPENED with — frozen, not read at save time.
   * A focus refetch can advance the page object while the modal still holds the
   * text it was opened with; pairing that fresh number with older text makes
   * compare-and-set approve exactly the overwrite it exists to refuse.
   */
  const [editBaseRevision, setEditBaseRevision] = useState<number | null>(null);
  /**
   * And the VALUES the form opened with. The number alone is not enough: any writer
   * that changes text without moving the counter leaves it truthful-looking, and
   * the service used to fill this in from a read taken moments before the write —
   * comparing the server with itself, which always agrees.
   */
  const [editBaseContent, setEditBaseContent] = useState<Record<string, unknown> | null>(null);
  const [editTitleSeen, setEditTitleSeen] = useState<PrayerTitleSeen>();
  const [editDescriptionSeen, setEditDescriptionSeen] = useState<PrayerTextOpening>();
  const [editTagBasis, setEditTagBasis] = useState<DocumentTagOpening>();
  const [showAddUpdate, setShowAddUpdate] = useState(false);
  const [answerOpening, setAnswerOpening] = useState<{ prayer: PrayerRequest; status?: PrayerStatusOpening; text?: PrayerTextOpening } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // A window that is open when its prayer goes (deleted on another device) stays open on the prayer it was opened on: the words typed
  // in it live only in that window, and a page that stops drawing it takes them away without a word.
  const lastPrayer = useRef(livePrayer);
  if (livePrayer) lastPrayer.current = livePrayer;
  const windowOpen = showEdit || showAddUpdate || Boolean(answerOpening);
  // Only the prayer of THIS address is held: a window left open from another prayer never shows it under a new address.
  const held = lastPrayer.current?.id === id ? lastPrayer.current : null;
  const prayer = livePrayer ?? (windowOpen ? held : null);
  // «Deleted» is said only when a complete answer says so; while the list is read again, offline or after a failed read, the window just stays.
  const goneWhileOpen = !livePrayer && Boolean(prayer) && presence?.kind === 'absent';

  const sortedUpdates = useMemo(
    () =>
      prayer
        ? [...prayer.updates].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [prayer]
  );

  const highlightQuery = searchParams.get('q')?.trim() ?? '';
  const focus = searchParams.get('focus') ?? '';
  const focusUpdateId = searchParams.get('updateId') ?? '';
  const focusTargetId = useMemo(() => {
    if (!highlightQuery) {
      return null;
    }

    if (focus === 'update' && focusUpdateId) {
      return `prayer-update-${focusUpdateId}`;
    }

    if (PRAYER_FOCUS_TYPES.has(focus)) {
      return `prayer-focus-${focus}`;
    }

    return null;
  }, [focus, focusUpdateId, highlightQuery]);

  // The address's way in, taken once: the prayer saved or coming again never scrolls back to it and flashes it again
  // (BUG-20261027-plan-scrolls-back-to-section). The ring leaves on its own clock, whatever the prayer does meanwhile.
  const wayIn = useWayInOnce();
  useEffect(() => {
    const wayInKey = focusTargetId ? `${id}:${focusTargetId}` : null;
    if (!wayIn.arriving(wayInKey) || !wayInKey || !focusTargetId || !prayer || typeof window === 'undefined') {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      const targetElement = document.getElementById(focusTargetId);
      if (!targetElement) {
        return;
      }
      wayIn.take(wayInKey);

      const exactMatch = targetElement.querySelector('mark');
      const scrollTarget = exactMatch ?? targetElement;
      scrollTarget.scrollIntoView({ block: 'center', behavior: 'smooth' });

      targetElement.classList.add(
        'ring-2',
        'ring-rose-300',
        'ring-offset-2',
        'dark:ring-rose-700',
        'dark:ring-offset-gray-900'
      );
      window.setTimeout(() => {
        targetElement.classList.remove(
          'ring-2',
          'ring-rose-300',
          'ring-offset-2',
          'dark:ring-rose-700',
          'dark:ring-offset-gray-900'
        );
      }, 2200);
    }, 50);

    return () => window.clearTimeout(timeoutId);
  }, [focusTargetId, prayer, id, wayIn]);

  if (loading || detailLoading) {
    return (
      <div className={`max-w-2xl mx-auto ${PAGE_SIDE[4]} py-6 space-y-4`} data-page-loading="">
        <div className="h-8 w-32 bg-gray-100 dark:bg-gray-800 rounded animate-pulse" />
        <div className="h-24 bg-gray-100 dark:bg-gray-800 rounded-xl animate-pulse" />
        <div className="h-16 bg-gray-100 dark:bg-gray-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!prayer) {
    return <RecordUnavailable presence={presence} onBack={() => router.push('/prayers')} onRetry={refresh} />;
  }

  // The record is gone: nothing is written, the window keeps its words, and the person is told once, in words.
  const refuseGone = () => refusedWrite('not-found', 'The prayer was deleted', t('prayer.detail.goneCannotSave'));
  const handleEdit = (payload: PrayerFormPayload) => {
    if (goneWhileOpen) return refuseGone();
    // State the revision this edit was built from, so a save from a tab that never
    // saw another device's change is refused rather than replacing it.
    return updatePrayer(
      prayer.id,
      payload,
      editBaseRevision ?? prayer.rev?.[PRAYER_CORE_AGGREGATE] ?? 0,
      editBaseContent,
      editTitleSeen,
      editTagBasis,
      editDescriptionSeen
    );
  };

  const handleDelete = async () => {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    // Navigate only after the engine has durably captured this deletion.
    const submission = deletePrayer(prayer.id);
    try {
      // The hook reports capture failure; engine recovery owns later delivery refusal.
      await awaitWriteOperation(submission, () => undefined);
      // replace, not push: we are ON the page of the thing being deleted, so pushing leaves a dead entry in history and Back re-opens it.
      router.replace('/prayers');
    } catch {
      // Recovery owns the terminal error; stay on the prayer that was not deleted.
    }
  };

  const handleAddUpdate = (text: string, options?: { recordingId: string }) => {
    if (goneWhileOpen) return refuseGone();
    // The modal closes only after the engine has durably captured the update.
    return options ? addUpdate(prayer.id, text, options) : addUpdate(prayer.id, text);
  };

  const openAnswer = () => setAnswerOpening({ prayer, status: observeStatus(prayer), text: observeText(prayer, 'answerText') });

  const handleSetStatus = (status: PrayerStatus) => {
    if (status === 'answered') {
      openAnswer();
      return skippedWrite();
    }
    const submission = setStatus(prayer.id, status);
    // A local capture is not a server-confirmed status change.
    void awaitWriteOperation(submission, () => undefined)
      .then((acceptance) => { if (acceptance) announceIfPersisted(acceptance, () => toast.success(t('prayer.toast.statusChanged'))); })
      .catch(() => undefined);
    return submission;
  };

  const handleMarkAnswered = (answerText?: string) => {
    if (goneWhileOpen) return refuseGone();
    if (!answerOpening) return skippedWrite();
    const { prayer: opening, status, text } = answerOpening;
    // The answer stays anchored to the text that was visible when the modal opened.
    return setStatus(opening.id, 'answered', answerText, opening.rev?.[PRAYER_STATUS_AGGREGATE] ?? 0,
      { status: opening.status, answerText: opening.answerText ?? null }, status, text);
  };

  const titleHistory = observeTitle(prayer);
  const tagHistory = observeTagBasis(prayer);
  const statusHistory = observeStatus(prayer);
  const historyGeneration = statusHistory?.generation ?? titleHistory?.generation;
  const isActive = prayer.status === 'active';

  // A reference in the prayer opens its verse in a window, as in a note or a group (case 2026-10-12-block-diagram, L8);
  // the words of the whole prayer say its language («1Цар» is 1 Kings in a Ukrainian prayer), not one line alone.
  const prayerLanguage = textLanguage([prayer.title, prayer.description, prayer.answerText, ...(prayer.updates ?? []).map((update) => update.text)].filter(Boolean).join(' '));
  return (
    <ScriptureLinksInWindow writtenIn={prayerLanguage}>
    <div className={`max-w-2xl mx-auto break-words ${PAGE_SIDE[4]} py-6 space-y-6`}>
      {discardDialog}
      {/* A save was TURNED AWAY. The optimistic cache was rolled back to the server's
          truth, so this banner holds the only remaining copy of what was typed. */}
      <UnreadableConflictDrafts owner={user?.uid}
        sources={[...(saveConflictChoices?.unreadableSources ?? []), ...(statusConflictChoices?.unreadableSources ?? [])]}
        failed={saveConflictChoices?.unreadableFailed || statusConflictChoices?.unreadableFailed} />
      {saveConflict && (
        <SaveConflictBanner
          entityKey="entityRecord"
          pendingText={saveConflict.payload.updates.title ?? saveConflict.payload.updates.description ?? undefined}
          copyOptions={saveConflictChoices?.copies.map(copy => ({ key: copy.key, label: copy.value.payload.updates.title ?? copy.value.payload.updates.description ?? t('freshness.conflictPendingLabel') }))}
          selectedCopyKey={saveConflictChoices?.selectedKey}
          onChooseCopy={saveConflictChoices?.select}
          onKeepMine={keepMineOnConflict}
          onTakeTheirs={takeTheirsOnConflict}
          busy={resolvingConflict}
        />
      )}
      {/* The ANSWER was turned away. It is the longest text on this screen and it
          lived only inside the modal — the backdrop, the ✕ and a reload all took it.
          Its own aggregate, so its own banner: a refused title must not displace it. */}
      {statusConflict && (
        <SaveConflictBanner
          entityKey="entityRecord"
          pendingText={statusConflict.payload.answerText ?? undefined}
          copyOptions={statusConflictChoices?.copies.map(copy => ({ key: copy.key, label: copy.value.payload.answerText ?? t(`prayer.status.${copy.value.payload.status}`) }))}
          selectedCopyKey={statusConflictChoices?.selectedKey}
          onChooseCopy={statusConflictChoices?.select}
          onKeepMine={keepMineOnStatusConflict}
          onTakeTheirs={takeTheirsOnStatusConflict}
          busy={resolvingConflict}
        />
      )}
      {/* Back */}
      <Link href="/prayers" className="inline-flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:text-rose-500 transition-colors">
        <ArrowLeftIcon className="h-4 w-4" />
        {t('prayer.title')}
      </Link>

      {/* Prayer card */}
      <div className={`bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl py-5 ${CARD_SIDE[5]} space-y-4`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <PrayerStatusBadge status={prayer.status} />
            <p
              id="prayer-focus-title"
              className="rounded-md text-base font-semibold text-gray-900 dark:text-gray-100 leading-snug transition-shadow"
            >
              <ScriptureText text={prayer.title} searchQuery={highlightQuery} />
            </p>
            {prayer.description && (
              <p
                id="prayer-focus-description"
                className="rounded-md text-sm text-gray-600 dark:text-gray-400 transition-shadow"
              >
                <ScriptureText text={prayer.description} searchQuery={highlightQuery} />
              </p>
            )}
            {prayer.tags && prayer.tags.length > 0 && (
              <div id="prayer-focus-tags" className="flex flex-wrap gap-1 rounded-md transition-shadow">
                {prayer.tags.map((tag) => (
                  <Chip key={tag} tone="neutral" size="sm" wrapLabel>
                    <HighlightedText text={tag} searchQuery={highlightQuery} />
                  </Chip>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Meta */}
        <div className={`flex flex-wrap gap-4 text-xs ${NEUTRAL_CAPTION} border-t border-gray-100 dark:border-gray-700 pt-3`}>
          <span className="flex items-center gap-1">
            <ClockIcon className="h-3.5 w-3.5" />
            {t('prayer.detail.addedOn')}: {formatDay(prayer.createdAt, dateLocale)}
          </span>
          <span className="flex items-center gap-1">
            <ClockIcon className="h-3.5 w-3.5" />
            {t('prayer.detail.updatedOn')}: {formatDay(prayer.updatedAt, dateLocale)}
          </span>
          {prayer.answeredAt && (
            <span className="flex items-center gap-1 text-green-600 dark:text-green-400">
              <CheckCircleIcon className="h-3.5 w-3.5" />
              {t('prayer.detail.answeredOn')}: {formatDay(prayer.answeredAt, dateLocale)}
            </span>
          )}
        </div>

        {/* Actions row */}
        <fieldset disabled={goneWhileOpen} className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0 pt-1">
          <button
            onClick={() => setShowAddUpdate(true)}
            className="flex items-center gap-1 px-3 py-1.5 text-sm bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors font-medium"
          >
            <PlusIcon className="h-4 w-4" />
            {t('prayer.actions.addUpdate')}
          </button>

          {isActive ? (
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => handleSetStatus('answered')}
                className="flex items-center gap-1 px-3 py-1.5 text-sm bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-600 transition-colors"
              >
                <CheckCircleIcon className="h-4 w-4 text-green-500" />
                {t('prayer.actions.markAnswered')}
              </button>
              <button
                onClick={() => handleSetStatus('not_answered')}
                className="flex items-center gap-1 px-3 py-1.5 text-sm bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-600 transition-colors"
              >
                <XCircleIcon className="h-4 w-4 text-gray-400" />
                {t('prayer.actions.markNotAnswered')}
              </button>
            </div>
          ) : (
            <button
              onClick={() => handleSetStatus('active')}
              className="flex items-center gap-1 px-3 py-1.5 text-sm bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-600 transition-colors"
            >
              <ClockIcon className="h-4 w-4 text-blue-500" />
              {t('prayer.actions.markActive')}
            </button>
          )}

          <div className="flex gap-1 ml-auto">
            <button
              onClick={() => {
                setEditBaseRevision(prayer.rev?.[PRAYER_CORE_AGGREGATE] ?? 0);
                setEditTitleSeen(observeTitle(prayer));
                setEditDescriptionSeen(observeText(prayer, 'description'));
                setEditTagBasis(observeTagBasis(prayer));
                setEditBaseContent({
                  title: prayer.title,
                  description: prayer.description ?? null,
                  tags: prayer.tags ?? [],
                });
                setShowEdit(true);
              }}
              className="flex items-center gap-1 px-3 py-1.5 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 rounded-lg"
            >
              <PencilIcon className="h-4 w-4" />
              {t('prayer.actions.edit')}
            </button>

            <button
              onClick={handleDelete}
              className={`flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg transition-colors ${
                confirmDelete
                  ? 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400 font-medium'
                  : 'text-gray-400 hover:text-red-500'
              }`}
            >
              <TrashIcon className="h-4 w-4" />
              {confirmDelete ? t('prayer.delete.confirm_button') + '?' : t('prayer.actions.delete')}
            </button>
          </div>
        </fieldset>
      </div>

      {/* God's Answer */}
      {prayer.status === 'answered' && (
        <div
          id="prayer-focus-answer"
          className={`bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800/50 rounded-xl py-5 ${CARD_SIDE[5]} transition-shadow`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <CheckCircleIcon className="h-4 w-4 text-green-600 dark:text-green-400" />
              <h2 className="text-sm font-semibold text-green-800 dark:text-green-300">
                {t('prayer.answerText.label')}
              </h2>
            </div>
            <button
              onClick={openAnswer}
              disabled={goneWhileOpen}
              className="text-xs disabled:opacity-50 text-green-600 dark:text-green-400 hover:text-green-800 dark:hover:text-green-200 transition-colors"
            >
              {prayer.answerText ? t('prayer.answerText.edit') : t('prayer.answerText.add')}
            </button>
          </div>
          {prayer.answerText ? (
            <p className="text-sm text-green-900 dark:text-green-100 whitespace-pre-wrap leading-relaxed">
              <ScriptureText text={prayer.answerText} searchQuery={highlightQuery} />
            </p>
          ) : (
            <p className="text-sm text-green-600/70 dark:text-green-400/60 italic">
              {t('prayer.answerText.add')}...
            </p>
          )}
        </div>
      )}

      {user?.uid && tagHistory && <TagHistory<DocumentTagHistoryPage['entries'][number], DocumentTagHistoryPage>
        key={JSON.stringify(['tags', user.uid, prayer.id, tagHistory.generation])} owner={user.uid} id={prayer.id}
        generation={tagHistory.generation} tags={prayer.tags ?? []} disabled={goneWhileOpen || resolvingConflict || Boolean(saveConflict)}
        identify={page => page.documentId} path={'/api/data-engine/documents/prayerRequests/' + encodeURIComponent(prayer.id) + '/prayer-tag-history'}
        select={entries => entries.flatMap(entry => entry.tags.map(tag => ({ id: entry.id, ...tag })))}
        onRestore={(tag, present) => {
          const opening = prayer.tags ?? [];
          const tags = present ? [...opening, tag] : opening.filter(value => value !== tag);
          return updatePrayer(prayer.id, { tags: tags.length ? tags : undefined }, prayer.rev?.[PRAYER_CORE_AGGREGATE] ?? 0,
            { tags: opening }, undefined, tagHistory);
        }} />}
      {user?.uid && titleHistory && <DocumentFieldHistory
        key={JSON.stringify(['title', user.uid, prayer.id, titleHistory.generation])}
        current={prayer.title} disabled={goneWhileOpen || resolvingConflict || Boolean(saveConflict)}
        session={{ owner: user.uid, prayerId: prayer.id, generation: titleHistory.generation,
          restore: (title: string) => updatePrayer(prayer.id, { title }, prayer.rev?.[PRAYER_CORE_AGGREGATE] ?? 0,
            { title: prayer.title }, titleHistory) }} />}

      {user?.uid && historyGeneration && <DocumentMetadataHistory<PrayerStatusField>
        key={JSON.stringify(['status', user.uid, prayer.id, historyGeneration])}
        owner={user.uid} collection="prayerRequests" id={prayer.id} generation={historyGeneration}
        current={{ status: prayer.status, answeredAt: prayer.answeredAt }}
        disabled={() => goneWhileOpen || !statusHistory || resolvingConflict || Boolean(statusConflict)}
        prefix="prayer.history" nullable={['answeredAt']}
        labels={{ status: 'prayer.history.status', answeredAt: 'prayer.detail.answeredOn' }}
        describeValue={(field, value) => {
          if (value === null) return t('prayer.history.notSet');
          return field === 'status' ? t(`prayer.status.${value}`) : formatDateTimeForLocale(value, language);
        }}
        onRestore={async (field, value) => {
          if (statusHistory) await restoreStatusField(prayer.id, field, value, statusHistory);
        }} />}

      {/* Updates timeline */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">
            {t('prayer.detail.updates')}
            {prayer.updates.length > 0 && (
              <span className={`ml-1.5 text-xs font-normal ${NEUTRAL_CAPTION}`}>({prayer.updates.length})</span>
            )}
          </h2>
        </div>

        {sortedUpdates.length === 0 ? (
          <p className={`text-sm ${NEUTRAL_CAPTION} text-center py-4`}>
            {t('prayer.detail.noUpdates')}
          </p>
        ) : (
          <div className="space-y-2">
            {sortedUpdates.map((update) => (
              <div
                key={update.id}
                id={`prayer-update-${update.id}`}
                className="bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 rounded-lg px-4 py-3 transition-shadow"
              >
                <p className="text-sm text-gray-800 dark:text-gray-200 whitespace-pre-wrap">
                  <ScriptureText text={update.text} searchQuery={highlightQuery} />
                </p>
                <p className={`mt-1 text-xs ${NEUTRAL_CAPTION}`}>
                  {formatDayTime(update.createdAt, dateLocale)}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {goneWhileOpen && <p role="status" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-50">{t('prayer.detail.goneWhileEditing')}</p>}
      {/* Modals */}
      {showEdit && (
        <CreatePrayerModal
          mode="edit"
          initialValues={prayer}
          onClose={() => setShowEdit(false)}
          onSubmit={handleEdit}
        />
      )}
      {showAddUpdate && (
        <AddUpdateModal
          prayerId={prayer.id}
          onClose={() => setShowAddUpdate(false)}
          onSubmit={handleAddUpdate}
        />
      )}
      {answerOpening && (
        <MarkAnsweredModal
          prayerId={prayer.id}
          answerToEdit={answerOpening.prayer.status === 'answered' ? { text: answerOpening.prayer.answerText } : undefined}
          onClose={() => setAnswerOpening(null)}
          onSubmit={handleMarkAnswered}
        />
      )}
    </div>
    </ScriptureLinksInWindow>
  );
}
