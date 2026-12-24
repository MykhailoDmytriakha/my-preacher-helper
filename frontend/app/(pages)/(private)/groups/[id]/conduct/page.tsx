'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useLayoutEffect, useMemo, useState } from 'react';

import ConductBlock from '@/components/groups/conduct/ConductBlock';
import ConductOverview from '@/components/groups/conduct/ConductOverview';
import ConductPreflight from '@/components/groups/conduct/ConductPreflight';
import { useGroupFlowComparison } from '@/components/groups/groupFlowComparison';
import { RecordUnavailable } from '@/components/RecordUnavailable';
import { GroupDetailSkeletonCards } from '@/components/skeletons/GroupDetailSkeleton';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { DataDocumentProvider } from '@/data-engine/react.client';
import { useGroupConductForm } from '@/hooks/useGroupConductForm';
import { useGroupDataDocument } from '@/hooks/useGroupDataDocument';
import { useMeetingClock } from '@/hooks/useMeetingClock';
import { useModalLayer } from '@/hooks/useModalLayer';
import { useRouteId } from '@/hooks/useRouteId';
import { useWayInOnce } from '@/hooks/useWayInOnce';
import { GroupFlowItem } from '@/models/models';
import { startFromStep } from '@/utils/conductAddress';
import { groupLanguage } from '@/utils/documentLanguage';
import { normalizeFlow, stepsWithBlocks } from '@/utils/groupFlow';
import { OUTSIDE_SHELL } from '@/utils/phoneWidth';
import { useTranslation } from '@locales/useTranslation';

import type { RecordReadNotice } from '@/components/common/recordReadSummary';
import type { Group, GroupBlockTemplate } from '@/models/models';
import type { ReactNode } from 'react';

type Phase = 'preflight' | 'conducting' | 'overview';

export default function ConductPage() {
  const groupId = useRouteId();
  return <DataDocumentProvider key={groupId} resource={{ collection: 'groups', id: groupId }} options={{ slot: 'group-conduct', autoSave: false, readOnlyCopy: true }}>
    <EngineConductPage groupId={groupId} />
  </DataDocumentProvider>;
}
function EngineConductPage({ groupId }: { groupId: string }) {
  const { t } = useTranslation();
  const document = useGroupDataDocument(groupId);
  const available = (Boolean(document.document.confirmed?.value) || document.document.presence.kind === 'creating')
    && document.document.presence.kind !== 'absent' && document.document.presence.kind !== 'deleting';
  const { form, flow, updateDuration, saveDurations, recovery } = useGroupConductForm(groupId, available);
  const deleted = form.status?.phase === 'deleted';
  const checkpoint = document.document.state?.checkpoint;
  const comparison = useGroupFlowComparison(checkpoint, t);
  /*
   * A COPY FOR READING STILL RUNS THE MEETING. Only the setup writes — the durations, saved on
   * Start — and the meeting itself lives in this page: steps, timers, the overview. So while the
   * device storage is silent the same screen runs on the copy, the durations stay as saved, and
   * Start saves nothing. It is the same ConductView in the same place, so when the storage answers
   * mid-meeting the meeting goes on where it was. This screen covers the app's DeviceStorageNotice,
   * so the setup says the reason itself.
   */
  if (document.document.readOnly && document.group) {
    return <ConductView groupId={groupId} group={document.group} loading={false} saveFlow={async () => undefined}
      readNotice={{ subject: document.document.recoveryIdentity, relatedSubjects: [form.recoveryIdentity], words: document.document.errorWords }} presence={document.document.presence} onRetry={document.refresh} lockDurations readOnlyNote={document.document.readOnlyReason} />;
  }
  const formFeedback = form.mirrorsDocumentConflict ? { status: null }
    : { status: form.status, error: form.error, errorWords: form.errorWords };
  const feedback = <div className="shrink-0 px-5 py-2 empty:hidden">
    <DataSyncStatus comparison={comparison} subject={document.document.recoveryIdentity} status={document.status} error={document.error} errorWords={document.errorWords} onRetry={document.refresh}
      onAcceptRemote={() => document.acceptRemote(comparison ? checkpoint : undefined)}
      onKeepLocal={() => document.keepLocal(comparison ? checkpoint : undefined)} />
    {form.active && <DataSyncStatus subject={form.recoveryIdentity} {...formFeedback} onRetry={form.retry}
      onKeepLocal={form.keepLocal} onAcceptRemote={form.acceptRemote}
      recoveryChoices={recovery.choices} onRecover={recovery.recover}
      recoveryLoading={recovery.loading} recoveryError={recovery.error} onDiscardRecovery={recovery.discard} />}
  </div>;
  return <ConductView groupId={groupId} group={document.group ? { ...document.group, flow } : null}
    readNotice={{ subject: document.document.recoveryIdentity, relatedSubjects: [form.recoveryIdentity], words: document.document.errorWords }} presence={document.document.presence} onRetry={document.refresh}
    loading={document.loading || form.loading} saveFlow={saveDurations}
    updateDuration={(id, duration) => { void updateDuration(id, duration).catch(() => undefined); }}
    setupDisabled={form.loading || !form.active || form.busy || deleted}
    startDisabled={form.documentChoiceRequired || !available || deleted} feedback={feedback} />;
}
function ConductView({ groupId, group, loading, saveFlow, updateDuration, setupDisabled = false, startDisabled = false, lockDurations = false, readOnlyNote, feedback, presence, onRetry, readNotice }: {
  readNotice?: RecordReadNotice; presence?: import('@/data-engine/recordPresence').RecordPresence; onRetry?: () => unknown | Promise<unknown>;
  groupId: string; group: Group | null; loading: boolean; saveFlow: (flow: GroupFlowItem[]) => Promise<void>;
  updateDuration?: (id: string, durationMin: number | null) => void; setupDisabled?: boolean; startDisabled?: boolean;
  lockDurations?: boolean; readOnlyNote?: string | null; feedback?: ReactNode;
}) {
  const router = useRouter();
  const { t } = useTranslation();

  const [phase, setPhase] = useState<Phase>('preflight');
  const [currentIndex, setCurrentIndex] = useState(0);
  // What the meeting started with — its steps and their blocks — so the group changing underneath
  // (storage answering, another device editing) never takes a block out of a meeting in progress.
  const [localFlow, setLocalFlow] = useState<GroupFlowItem[] | null>(null);
  const [localTemplates, setLocalTemplates] = useState<GroupBlockTemplate[] | null>(null);
  const [totalMeetingMin, setTotalMeetingMin] = useState<number | null>(null);

  /*
   * THE BLOCK'S TIME AND THE WHOLE MEETING'S ARE ONE CLOCK (the owner, 2026-12-24). It starts with the meeting, not
   * with the setup, and stands only on Pause and after the last block: looking at the overview is not a pause.
   */
  const { blockTimes, elapsed: meetingElapsed, isPaused, start: startClock, moveTo: moveClockTo, setPaused } = useMeetingClock();

  const activeFlow = useMemo(() => {
    if (localFlow) return localFlow;
    if (group?.flow) return normalizeFlow(group.flow);
    return [];
  }, [localFlow, group]);

  const templates = localTemplates ?? group?.templates ?? [];

  const runMeeting = useCallback((updatedFlow: GroupFlowItem[], blocks: GroupBlockTemplate[], meetingMin: number | null, fromStep?: string) => {
    // Only the meeting goes past a step without a block: the group keeps it.
    const steps = stepsWithBlocks(updatedFlow, blocks).map(({ step }) => step);
    setLocalFlow(steps);
    setLocalTemplates(blocks);
    setTotalMeetingMin(meetingMin);
    const first = Math.max(0, steps.findIndex((step) => step.id === fromStep));
    setCurrentIndex(first);
    if (steps[first]) startClock(steps[first].id);
    setPhase('conducting');
  }, [startClock]);

  const handleStart = async (updatedFlow: GroupFlowItem[], meetingMin: number | null) => {
    try { await saveFlow(updatedFlow); } catch { return; }
    runMeeting(updatedFlow, group?.templates ?? [], meetingMin);
  };

  /*
   * «START FROM…» NAMES A STEP IN THE ADDRESS, AND THE MEETING STARTS THERE AT ONCE (the owner, 2026-12-18). Decided
   * once, on arrival: the group changing afterwards neither restarts the meeting nor pulls a person out of the setup.
   * Before paint, so the setup does not flash by. Nothing is saved — nobody has changed a duration — and the meeting
   * has no planned time, as in a setup left as it opens. A step that is gone, or a group that cannot start now, leaves the
   * ordinary setup on the screen.
   */
  const wayIn = useWayInOnce();
  const startFrom = startFromStep(useSearchParams());
  useLayoutEffect(() => {
    const arrival = startFrom && JSON.stringify([groupId, startFrom]);
    if (!wayIn.arriving(arrival) || !arrival || loading || !group) return;
    wayIn.take(arrival);
    const shown = stepsWithBlocks(activeFlow, group.templates).some(({ step }) => step.id === startFrom);
    if (shown && !startDisabled) runMeeting(activeFlow, group.templates, null, startFrom);
  }, [wayIn, startFrom, groupId, loading, group, activeFlow, startDisabled, runMeeting]);

  const goTo = (index: number) => {
    if (!activeFlow[index]) return;
    setCurrentIndex(index);
    moveClockTo(activeFlow[index].id);
    setPhase('conducting');
  };

  // "≡" hamburger — mid-meeting peek: the block is still in progress and its time goes on
  const handlePeek = useCallback(() => setPhase('overview'), []);

  // "Overview →" on last block — block is done, all blocks completed
  const handleCompleteAll = useCallback(() => {
    setCurrentIndex(activeFlow.length); // sentinel: all done
    moveClockTo(null);
    setPhase('overview');
  }, [activeFlow.length, moveClockTo]);

  const handleEnd = () => router.push(`/groups/${groupId}`);
  const handleBack = () => router.push(`/groups/${groupId}`);
  const layer = useModalLayer({ onClose: handleBack, browserHistory: false, closeOnEscape: false });
  const workspace = { ...layer, role: 'dialog', 'aria-modal': true, 'aria-label': group?.title || t('conduct.preflight.title') };

  // A meeting already running keeps its pinned blocks. Before Start, even an unanswered read has an exit.
  if (!group && phase === 'preflight') {
    return <div {...workspace} className={`page-gesture-follow fixed inset-0 z-[200] overflow-y-auto bg-white ${OUTSIDE_SHELL} dark:bg-gray-950`}>
      <RecordUnavailable readNotice={readNotice} presence={presence} checking={loading} pageLoading={loading} loadingFallback={<GroupDetailSkeletonCards ariaHidden />} onBack={() => router.push('/groups')} onRetry={onRetry}>{feedback}</RecordUnavailable>
    </div>;
  }
  if (loading && phase === 'preflight') {
    return <div {...workspace} className={`page-gesture-follow fixed inset-0 z-[200] overflow-y-auto bg-white ${OUTSIDE_SHELL} dark:bg-gray-950`}>
      <RecordUnavailable readNotice={readNotice} presence={presence} checking pageLoading loadingFallback={<GroupDetailSkeletonCards ariaHidden />} onBack={() => router.push('/groups')} onRetry={onRetry}>{feedback}</RecordUnavailable>
    </div>;
  }

  if (activeFlow.length === 0) {
    return (
      <div {...workspace} className="page-gesture-follow fixed inset-0 z-[200] flex flex-col items-center justify-center gap-4 bg-white dark:bg-gray-950">
        {feedback}
        <p className="text-gray-600 dark:text-gray-400">
          {t('groupFlow.emptyState', { defaultValue: 'No blocks yet' })}
        </p>
        <button
          onClick={handleBack}
          className="rounded-xl border border-gray-300 px-5 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          ← {t('conduct.preflight.backToGroup', { defaultValue: 'Back to group' })}
        </button>
      </div>
    );
  }

  const currentFlowItem = activeFlow[currentIndex];
  const currentTemplate = templates.find((tpl) => tpl.id === currentFlowItem?.templateId);

  return (
    <div {...workspace} className="page-gesture-follow fixed inset-0 z-[200] flex flex-col bg-white dark:bg-gray-950">
      {feedback}
      {phase === 'preflight' && readOnlyNote && (
        <p role="status" className="shrink-0 border-b border-amber-200 bg-amber-50 px-5 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          {readOnlyNote}
        </p>
      )}
      {phase === 'preflight' && (
        <ConductPreflight
          flow={activeFlow}
          templates={templates}
          onStart={handleStart}
          onUpdateDuration={updateDuration}
          disabled={setupDisabled}
          startDisabled={startDisabled}
          lockDurations={lockDurations}
          onBack={handleBack}
        />
      )}

      {phase === 'conducting' && currentFlowItem && currentTemplate && (
        <ConductBlock
          key={currentFlowItem.id}
          flowItem={currentFlowItem}
          template={currentTemplate}
          index={currentIndex}
          total={activeFlow.length}
          isPaused={isPaused}
          onPause={() => setPaused(true)}
          onResume={() => setPaused(false)}
          elapsed={blockTimes[currentFlowItem.id] ?? 0}
          meetingElapsed={meetingElapsed}
          meetingMin={totalMeetingMin}
          onPrev={() => goTo(currentIndex - 1)}
          onNext={() => goTo(currentIndex + 1)}
          onPeek={handlePeek}
          onCompleteAll={handleCompleteAll}
          groupWrittenIn={groupLanguage(group)}
        />
      )}

      {phase === 'overview' && (
        <ConductOverview
          flow={activeFlow}
          templates={templates}
          currentIndex={currentIndex}
          blockTimes={blockTimes}
          meetingElapsed={meetingElapsed}
          meetingMin={totalMeetingMin}
          onSelect={goTo}
          onEnd={handleEnd}
        />
      )}
    </div>
  );
}
