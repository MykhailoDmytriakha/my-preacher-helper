'use client';

import { useState } from 'react';

import { OutlineEditReviewProvider } from '@/components/plan-editor/OutlineEditReview';
import { useOutlineAnswerStage } from '@/components/sermon/outlineAnswerWork';
import { OutlineConflictQuestion } from '@/components/sermon/OutlineConflictQuestion';
import { StructureWriterContext, type StructureWriter } from '@/components/sermon/structureWriter';
import { StructureMoveDocument } from '@/components/sermon/useStructureMoveNotices';
import UnreadableConflictDrafts from '@/components/UnreadableConflictDrafts';
import { useQuietScreen } from '@/utils/quietScreen';

import type { OutlineConflictController } from '@/components/plan-editor/useOutlineConflict';
import type { useDataDocument } from '@/data-engine/react.client';
import type { Sermon } from '@/models/models';
import type { ReactNode } from 'react';

interface OutlineWriteRecoveryProps {
  owner: string | null;
  sermonId: string;
  document: Pick<ReturnType<typeof useDataDocument>, 'data' | 'readOnly' | 'state' | 'status' | 'confirmed' | 'recoveryIdentity' | 'outlineReviewVersion'
    | 'listRecoverable' | 'recover' | 'discardRecovery' | 'keepLocal' | 'acceptRemote'>;
  writer: StructureWriter;
  recovery: OutlineConflictController;
  children: ReactNode;
}

/**
 * A page that edits a sermon's plan: its writer, and the two questions a refused write of the plan can leave —
 * the engine's own comparison and the copy kept on this device (`OutlineConflictQuestion`). Both are answered
 * here, on the page; no window has to open for them.
 */
export function OutlineWriteRecovery({ owner, sermonId, document, writer, recovery, children }: OutlineWriteRecoveryProps) {
  const quiet = useQuietScreen();
  // The person has the kept question open on this page: the question itself holds the record (`recovery.editing`),
  // and this says that the hold is its own.
  const [answering, setAnswering] = useState(false);
  // The answer takes its hold synchronously on a cold opening, before the notice can report it in an effect.
  const writing = useOutlineAnswerStage(recovery.identity);
  const showQuestion = !recovery.editing || answering || Boolean(writing);
  const data = document.data as (Sermon & { userId?: string }) | null;
  const canReview = Boolean(owner && !document.readOnly && data && data.userId === owner);
  // A question of the engine's own stands in the document: every later write waits behind it.
  const engineQuestionOpen = Boolean(document.state?.checkpoint.conflicts.length);

  return <StructureWriterContext.Provider value={writer}>
    {!quiet && canReview && <UnreadableConflictDrafts owner={owner} sources={recovery.choices.unreadableSources} failed={recovery.choices.unreadableFailed} />}
    {/* The engine's own comparison comes first. */}
    <OutlineEditReviewProvider document={document} enabled={canReview} showActiveOutline={showQuestion}>
      {/* Over a sermon being preached the question waits; the plan page says it after preaching. */}
      {!quiet && canReview && showQuestion && <OutlineConflictQuestion sermonId={sermonId} writer={writer} recovery={recovery}
        engineQuestionOpen={engineQuestionOpen} onAnswering={setAnswering} />}
      <StructureMoveDocument.Provider value={document}>{children}</StructureMoveDocument.Provider>
    </OutlineEditReviewProvider>
  </StructureWriterContext.Provider>;
}
