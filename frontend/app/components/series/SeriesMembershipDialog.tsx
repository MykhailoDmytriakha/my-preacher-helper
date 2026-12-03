'use client';

import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { useEffect, useRef, useState } from 'react';

import { ChoiceList, ChoiceRow } from '@/components/ui/ChoiceList';
import FormDialog, { FormActions } from '@/components/ui/FormDialog';
import { FORM_INPUT_CLASS } from '@/components/ui/FormField';
import { DataMembershipStatus } from '@/data-engine/DataMembershipStatus';
import { useDataEngine, useDataMembership } from '@/data-engine/react.client';
import { useDashboardSermons } from '@/hooks/useDashboardSermons';
import { useDndKitAccessibility } from '@/hooks/useDragAnnouncements';
import { useGroupsRead } from '@/hooks/useGroupsRead';
import { useAuth } from '@/providers/AuthProvider';
import { hydrateSeries } from '@/utils/seriesDocument';
import { matchesSermonQuery, tokenizeQuery } from '@/utils/sermonSearch';
import { useTranslation } from '@locales/useTranslation';

import { SeriesChoiceTiles } from './SeriesChoiceTiles';
import { SeriesMembershipHistory } from './SeriesMembershipHistory';

import type { SeriesMembershipComparison } from '@/data-engine/seriesMembershipHistory';
import type { SeriesReorderComparison } from '@/data-engine/seriesReorder';
import type { Series, SeriesItem } from '@/models/models';
import type { KeyboardEvent } from 'react';

type Member = Pick<SeriesItem, 'type' | 'refId'>;
export type SeriesMembershipDialogMode = 'sermon' | 'group' | 'reorder' | 'remove' | 'recover' | 'target';
const same = (left: Member, right: Member) => left.type === right.type && left.refId === right.refId;
const UNKNOWN_LABEL = 'common.unknown';

function preventSearchSubmit(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
}

/** The complete stage opens before any selection; only explicit Save submits it. */
export function SeriesMembershipDialog({ seriesId, mode, member, recoveryId, onClose, onCreateSermon }: {
  seriesId: string; mode: SeriesMembershipDialogMode; member?: Member; recoveryId?: string; onClose: () => void; onCreateSermon?: () => void;
}) {
  const { t } = useTranslation();
  const action = useDataMembership(), attempted = useRef<object | null>(null);
  const [saving, setSaving] = useState(false);
  const [resolvingOrder, setResolvingOrder] = useState(false);
  const [reviewedMember, setReviewedMember] = useState<Member | null>(null);
  const targetMember = mode === 'target' ? member : reviewedMember;
  const open = async () => {
    if (recoveryId) await action.recover(recoveryId); else await action.begin();
    if (!recoveryId && mode === 'remove' && member) await action.update({ kind: 'remove', refs: [member] });
  };
  useEffect(() => {
    if (!action.ready || attempted.current === action.recoveryIdentity) return;
    attempted.current = action.recoveryIdentity; void open().catch(() => undefined);
  });
  const targetId = action.action?.kind === 'assign' ? action.action.targetId
    : action.action?.kind === 'reorder' ? action.action.seriesId : seriesId;
  const target = action.values.find(entry => entry.id === targetId);
  const series = target ? hydrateSeries({ ...target.value, id: targetId } as unknown as Series) : null;
  const editing = action.phase === 'editing';
  const showSelection = editing || (action.phase === 'saving' && Boolean(action.error));
  const kind = action.action?.kind ?? (mode === 'reorder' ? 'reorder' : mode === 'remove' ? 'remove' : 'assign');
  const selected = action.action?.kind === 'assign' ? action.action.refs : [];
  const changeSelection = (refs: Member[]) => action.update(refs.length ? { kind: 'assign', targetId, refs } : null);
  const save = async () => {
    if (saving || !editing || !action.durable || !action.action) return;
    setSaving(true);
    try { await action.save(); action.dismiss(); onClose(); }
    catch { /* The stage retains the original action and its error. */ }
    finally { setSaving(false); }
  };
  const retry = async () => {
    if (action.phase === 'saving') { await action.save(); action.dismiss(); onClose(); return; }
    if (action.phase) await action.retry();
    else await open();
  };
  const cancel = async () => { await action.cancel(); onClose(); };
  const review = async (compared: readonly SeriesMembershipComparison[]) => {
    const refs = action.action?.kind === 'assign' || action.action?.kind === 'remove' ? action.action.refs : [];
    await action.reviewAssignment(compared);
    if (refs.length === 1) setReviewedMember(refs[0]);
  };
  const title = t(dialogTitle(targetMember ? 'target' : mode, kind));
  // A press beside the window, the ✕ and Escape cancel as «Отмена» does: a closed window keeps no draft behind (the owner, 2026-10-31).
  // The series as tiles take the width of a wider window: three across instead of two.
  return <FormDialog title={title} eyebrow={series?.title} size={targetMember ? 'standard' : undefined} closeDisabled={resolvingOrder} onClose={() => { void cancel().catch(onClose); }} showCloseButton
    onSubmit={event => { event.preventDefault(); void save(); }}
    footer={editing ? (
      <FormActions onCancel={() => { void cancel().catch(() => undefined); }} cancelLabel={t('common.cancel')}
        submitLabel={t('common.save')} saving={saving} submitDisabled={!action.durable || !action.action} unsaved={action.action !== null} />
    ) : undefined}>
    <div className="space-y-4">
      <DataMembershipStatus action={{ ...action, retry }} onDiscarded={onClose} onReview={review} onKeep={action.keepAssignment} />
      {action.delivery?.reorderComparison && <ReorderComparison comparison={action.delivery.reorderComparison} action={action} onClose={onClose}
        busy={resolvingOrder} setBusy={setResolvingOrder} />}
      {showSelection && targetMember && <TargetChoices action={action} member={targetMember} disabled={saving || !editing} />}
      {showSelection && !targetMember && mode !== 'target' && series && kind === 'assign' && <fieldset disabled={saving || !editing} className="space-y-4">
        {mode !== 'group' && <SermonChoices current={series.items ?? []} selected={selected} onChange={changeSelection} />}
        {(mode === 'group' || mode === 'recover') && <GroupChoices current={series.items ?? []} selected={selected} onChange={changeSelection} />}
      </fieldset>}
      {editing && mode === 'sermon' && onCreateSermon && <button type="button" className="rounded-lg border px-3 py-2"
        disabled={saving} onClick={() => { action.dismiss(); onCreateSermon(); }}>{t('addSermon.createNewSermon')}</button>}
      {showSelection && series && kind === 'reorder' && <ReorderChoices items={series.items ?? []} disabled={saving || !editing}
        onChange={(itemIds, movedItemId) => action.update({ kind: 'reorder', seriesId: targetId, itemIds }, movedItemId)} />}
      {kind === 'remove' && <p>{t('workspaces.series.actions.membershipRemoveHint')}</p>}
    </div>
  </FormDialog>;
}

interface ChoicesProps { current: SeriesItem[]; selected: Member[]; onChange: (refs: Member[]) => Promise<void> }
interface MemberChoice { id: string; title: string; matches?: (tokens: string[]) => boolean }
const titleMatches = (title: string) => (tokens: string[]) => tokens.every(token => title.toLocaleLowerCase().includes(token));
function SermonChoices(props: ChoicesProps) {
  const { t } = useTranslation(), source = useDashboardSermons();
  // The sermon list's own search: title, verse, thought text and tags.
  return <MemberChoices {...props} type="sermon" rows={source.sermons.map(sermon => ({ id: sermon.id, title: sermon.title,
    matches: (tokens: string[]) => matchesSermonQuery(sermon, tokens, { searchInTitleVerse: true, searchInThoughts: true, searchInTags: true }, t) }))}
    loading={source.loading} error={source.error} />;
}
function GroupChoices(props: ChoicesProps) {
  const { user } = useAuth(), source = useGroupsRead(user?.uid ?? null);
  return <MemberChoices {...props} type="group" rows={source.groups.map(group => ({ id: group.id, title: group.title }))}
    loading={source.loading} error={source.error} />;
}
function MemberChoices({ type, rows, loading, error, current, selected, onChange }: ChoicesProps & {
  type: Member['type']; rows: MemberChoice[]; loading: boolean; error: unknown;
}) {
  const { t } = useTranslation(), [query, setQuery] = useState('');
  const selectedOfType = selected.filter(ref => ref.type === type);
  const unknown: MemberChoice[] = selectedOfType.filter(ref => !rows.some(row => row.id === ref.refId)).map(ref => ({ id: ref.refId, title: t(UNKNOWN_LABEL) }));
  const choices = [...rows, ...unknown]
    .filter(row => !current.some(item => same(item, { type, refId: row.id })) || selectedOfType.some(ref => ref.refId === row.id))
    .filter(row => (row.matches ?? titleMatches(row.title))(tokenizeQuery(query)));
  return <div className="space-y-3">
    <label className="block">
      <span className="mb-1 block text-sm font-medium">
        {type === 'sermon' ? t('workspaces.series.actions.searchSermons') : t('workspaces.series.actions.searchGroups')}
      </span>
      <input value={query} onChange={event => setQuery(event.target.value)} onKeyDown={preventSearchSubmit}
        placeholder={t('common.search')} className={FORM_INPUT_CLASS} />
    </label>
    {loading && <p>{t('common.loading')}</p>}
    {Boolean(error) && <p role="alert">{t('dataSync.readFailed')}</p>}
    {choices.length > 0 && <ChoiceList scrollable>{choices.map(row => {
      const ref = { type, refId: row.id }, checked = selected.some(item => same(item, ref));
      return <ChoiceRow key={row.id} type="checkbox" checked={checked} onChange={() => {
        void onChange(checked ? selected.filter(item => !same(item, ref)) : [...selected, ref]).catch(() => undefined);
      }}>{row.title}</ChoiceRow>;
    })}</ChoiceList>}
  </div>;
}

function useSeriesItemTitle() {
  const { t } = useTranslation(), { user } = useAuth();
  const { sermons } = useDashboardSermons(), { groups } = useGroupsRead(user?.uid ?? null);
  const sermonTitles = new Map(sermons.map(row => [row.id, row.title]));
  const groupTitles = new Map(groups.map(row => [row.id, row.title]));
  return (item: SeriesItem) => (item.type === 'sermon' ? sermonTitles : groupTitles).get(item.refId) || t(UNKNOWN_LABEL);
}

function ReorderComparison({ comparison, action, onClose, busy, setBusy }: {
  comparison: SeriesReorderComparison; action: ReturnType<typeof useDataMembership>; onClose: () => void;
  busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const { t } = useTranslation(), title = useSeriesItemTitle();
  const expired = action.errorWords && 'key' in action.errorWords && action.errorWords.key === 'workspaces.series.reorderRecovery.changed';
  const canReview = action.delivery?.canReviewReorder && !expired;
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    try { await operation(); } catch { /* The owning hook presents the error. */ }
    finally { setBusy(false); }
  };
  const heading = t('workspaces.series.reorderRecovery.heading');
  return <section aria-label={heading} className="space-y-3 text-sm">
    <h3 className="font-medium">{heading}</h3>
    <div className="grid gap-2 sm:grid-cols-2">
      {([['dataSync.yourVersion', comparison.proposed], ['dataSync.storedVersion', comparison.stored]] as const).map(([key, rows]) =>
        <div key={key} className="min-w-0 rounded-lg border p-3">
          <p className="font-medium">{t(key)}</p>
          <ol aria-label={t(key)} className="list-decimal space-y-1 break-words ps-5">
            {rows.map(item => <li key={item.id}>{title(item)}</li>)}
          </ol>
        </div>)}
    </div>
    {!action.delivery?.canChooseReorder && <p>{t('workspaces.series.reorderRecovery.dependent')}</p>}
    {action.delivery?.canChooseReorder && <>
      {!canReview && !expired && <p>{t('workspaces.series.reorderRecovery.unavailable')}</p>}
      <div className="flex flex-wrap gap-2">
        {canReview && <button type="button" disabled={busy} className="rounded-lg border px-3 py-1.5 disabled:opacity-50"
          onClick={() => { void run(() => action.reviewReorder(comparison)); }}>{t('workspaces.series.reorderRecovery.review')}</button>}
        <button type="button" disabled={busy} className="rounded-lg border px-3 py-1.5 disabled:opacity-50"
          onClick={() => { void run(async () => { await action.keepReorder(comparison); onClose(); }); }}>{t('dataSync.useStoredVersion')}</button>
      </div>
    </>}
  </section>;
}

function ReorderChoices({ items, disabled, onChange }: { items: SeriesItem[]; disabled: boolean; onChange: (ids: string[], movedItemId: string) => Promise<void> }) {
  const title = useSeriesItemTitle();
  // The drag hint and announcements in the interface language (BUG-20261006-library-screen-reader-words-english).
  const dndAccessibility = useDndKitAccessibility();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const move = (from: number, to: number) => {
    if (disabled || from < 0 || to < 0 || to >= items.length || from === to) return;
    void onChange(arrayMove(items, from, to).map(item => item.id), items[from].id).catch(() => undefined);
  };
  return <DndContext accessibility={dndAccessibility} sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
    if (over) move(items.findIndex(item => item.id === active.id), items.findIndex(item => item.id === over.id));
  }}><SortableContext items={items.map(item => item.id)} strategy={verticalListSortingStrategy}>
    <div className="space-y-2">{items.map((item, index) => <ReorderRow key={item.id} id={item.id} index={index}
      title={title(item)}
      count={items.length} disabled={disabled} move={direction => move(index, index + direction)} />)}</div>
  </SortableContext></DndContext>;
}
function ReorderRow({ id, index, title, count, disabled, move }: {
  id: string; index: number; title: string; count: number; disabled: boolean; move: (direction: number) => void;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id, disabled });
  return <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className="flex items-center justify-between gap-3 rounded-lg border p-3">
    <button type="button" {...attributes} {...listeners} disabled={disabled} className="touch-none cursor-grab rounded border px-2 py-1"
      aria-label={`${t('workspaces.series.detail.dragToReorder')}: ${title}`}>⠿</button>
    <span className="flex-1">{index + 1}. {title}</span>
    <div className="flex gap-2">{[-1, 1].map(direction => <button key={direction} type="button"
      disabled={disabled || index + direction < 0 || index + direction >= count}
      className="rounded border px-2 py-1 disabled:opacity-40" aria-label={`${t(direction < 0 ? 'common.moveUp' : 'common.moveDown')}: ${title}`}
      onClick={() => move(direction)}>{direction < 0 ? '↑' : '↓'}</button>)}</div>
  </div>;
}

function TargetChoices({ action, member, disabled }: { action: ReturnType<typeof useDataMembership>; member: Member; disabled: boolean }) {
  const { t } = useTranslation(), [query, setQuery] = useState('');
  const { owner } = useDataEngine();
  const rows = action.values.map(row => hydrateSeries({ ...row.value, id: row.id } as unknown as Series));
  const targetId = action.action?.kind === 'assign' ? action.action.targetId : action.action?.kind === 'remove' ? ''
    : rows.find(row => row.items?.some(item => same(item, member)))?.id ?? '';
  const change = (target: string) => { void action.update(target ? { kind: 'assign', targetId: target, refs: [member] }
    : { kind: 'remove', refs: [member] }).catch(() => undefined); };
  const shown = rows.filter(row => [row.title, row.theme, row.bookOrTopic].join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  return <fieldset disabled={disabled} className="space-y-3">
    <div className="relative">
      <MagnifyingGlassIcon aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
      <input aria-label={t('common.search')} placeholder={t('common.search')} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={preventSearchSubmit}
        className={`${FORM_INPUT_CLASS} pl-11`} />
    </div>
    {/* «Без серии» stays first whatever the search: it is the way out of every series. */}
    <SeriesChoiceTiles series={shown} selectedId={targetId} onSelect={change} />
    {owner && <SeriesMembershipHistory key={JSON.stringify([owner, member.type, member.refId])}
      owner={owner} member={member} action={action} currentSeriesId={targetId} disabled={disabled} />}
  </fieldset>;
}

function dialogTitle(mode: SeriesMembershipDialogMode, kind: 'assign' | 'remove' | 'reorder') {
  if (mode === 'target') return 'workspaces.series.actions.selectSeries';
  if (kind === 'remove') return 'workspaces.series.actions.removeFromSeries';
  if (kind === 'reorder') return 'workspaces.series.actions.reorder';
  if (mode === 'recover') return 'workspaces.series.membershipAssignment';
  return mode === 'group' ? 'workspaces.series.actions.addGroup' : 'workspaces.series.actions.addSermon';
}
