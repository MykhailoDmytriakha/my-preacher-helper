"use client";

import { motion } from "framer-motion";
import { BookOpen, Sparkles } from "lucide-react";
import dynamicImport from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from 'sonner';
import "@locales/i18n";

import RecordingDraftBanner from '@/components/audio-recorder/RecordingDraftBanner';
import { ScriptureLinksInWindow } from '@/components/bible/VerseWindow';
import { EnginePreachDateChips } from '@/components/calendar/EnginePreachDateChips';
import AudioRecorderPortalBridge from '@/components/sermon/AudioRecorderPortalBridge';
import ClassicThoughtsPanel from '@/components/sermon/ClassicThoughtsPanel';
import KnowledgeSection from "@/components/sermon/KnowledgeSection";
import { LegacyPreparationRecovery } from '@/components/sermon/LegacyPreparationRecovery';
import { ExegeticalPointHistory } from '@/components/sermon/prep/exegeticalPlan/ExegeticalPointHistory';
import ExegeticalPlanStepContent from '@/components/sermon/prep/ExegeticalPlanStepContent';
import GoalsStepContent from '@/components/sermon/prep/GoalsStepContent';
import HomileticPlanStepContent from '@/components/sermon/prep/HomileticPlanStepContent';
import { getActiveStepId } from '@/components/sermon/prep/logic';
import MainIdeaStepContent from '@/components/sermon/prep/MainIdeaStepContent';
import PrepStepCard from '@/components/sermon/prep/PrepStepCard';
import SpiritualStepContent from '@/components/sermon/prep/SpiritualStepContent';
import TextContextStepContent from '@/components/sermon/prep/TextContextStepContent';
import ThesisStepContent from '@/components/sermon/prep/ThesisStepContent';
import SermonHeader from "@/components/sermon/SermonHeader";
import SermonOutline from "@/components/sermon/SermonOutline";
import { structureChoicePending } from '@/components/sermon/structureChoicePending';
import StructureStats from "@/components/sermon/StructureStats";
import { SermonDetailSkeleton } from "@/components/skeletons/SermonDetailSkeleton";
import { EngineThoughtModal } from '@/components/thought/EngineThoughtModal';
import { useThoughtTagComparison } from '@/components/thought/useThoughtTagComparison';
import { DocumentFieldHistory } from '@/components/ui/DocumentFieldHistory';
import { UnsentWindowWords } from '@/components/UnsentWindowWords';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { DataDocumentProvider } from '@/data-engine/react.client';
import { useAiUsage } from '@/hooks/useAiUsage';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRouteId } from "@/hooks/useRouteId";
import { useSeries } from "@/hooks/useSeries";
import { sermonIsMissing } from "@/hooks/useSermonRead";
import { useShellPathname } from '@/hooks/useShellPathname';
import { useTags } from "@/hooks/useTags";
import { useWayInOnce } from "@/hooks/useWayInOnce";
import { useAuth } from "@/providers/AuthProvider";
import { logFailureOnce, type FailureWords } from '@/utils/actionFailureMessage';
import { ranOutOfTime } from "@/utils/aiTimeFailure";
import { newClientId } from "@/utils/clientId";
import { sermonLanguage } from "@/utils/documentLanguage";
import { claimRecordingDraftWork, deleteRecordingDraft, saveRecordingDraft } from '@/utils/recordingDraftStore';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { transcriptionFailureWords } from '@/utils/transcriptionRetryClient';
import { getSermonModeUrl } from '@/utils/urlUtils';
import { useThoughtFiltering } from '@hooks/useThoughtFiltering';
import { STRUCTURE_TAGS } from '@lib/constants';
import { useTranslation } from "@locales/useTranslation";
import { createAudioThought } from "@services/thought.service";
import { UI_COLORS } from "@utils/themeColors";
import {
  canonicalizeStructure,
} from "@utils/thoughtOrdering";
import { sermonHasInconsistentThoughts } from "@utils/thoughtStructureConsistency";

import { EngineScratchWorkspace } from './components/EngineScratchWorkspace';
import { EngineStructureWriterProvider } from './components/EngineStructureWriterProvider';
import { SERMON_WORKSPACE_SLOT, useSermonCoreDataDocument } from './hooks/useSermonCoreDataDocument';
import { useSermonThoughtsDataDocument } from './hooks/useSermonThoughtsDataDocument';
import { useThoughtPlacementComparison } from './structure/ThoughtLockHistory';

import type { Sermon, Thought, Preparation, BrainstormSuggestion } from "@/models/models";
import type { PreparationConfirmation } from "@/utils/preparationFieldValues";
import type { ReactNode } from "react";

export const dynamic = "force-dynamic";

type SermonUiMode = 'classic' | 'prep' | 'raw';
// The editor seeds state on mount, so every opening needs a distinct identity.
type EditingModalData = { thought: Thought; index: number; session: number };

const AudioRecorder = dynamicImport(
  () => import("@components/AudioRecorder").then((mod) => mod.AudioRecorder),
  {
    ssr: false,
    loading: () => <p>Loading recorder...</p>,
  }
);

const formatSuperscriptVerses = (text: string): string => {
  if (!text) return text;
  let result = text.replace(/^(\d{1,3})(?=\s)/, `<sup class="${NEUTRAL_CAPTION}">$1</sup>`);
  result = result.replace(/(\s)(\d{1,3})(?=\s)/g, `$1<sup class="${NEUTRAL_CAPTION}">$2</sup>`);
  return result;
};

const parseUiMode = (value: string | null | undefined): SermonUiMode | null => {
  if (value === 'classic' || value === 'prep' || value === 'raw') return value;
  return null;
};

const getSavedUiMode = (id: string): SermonUiMode | null => {
  if (typeof window !== 'undefined') {
    const savedMode = localStorage.getItem(`sermon-${id}-mode`);
    return parseUiMode(savedMode);
  }
  return null;
};

const getInitialUiMode = (modeParam: string | null, id: string): SermonUiMode => {
  const parsedMode = parseUiMode(modeParam);
  if (parsedMode) return parsedMode;
  const savedMode = getSavedUiMode(id);
  if (savedMode) return savedMode;
  return 'classic';
};

const PANE_TRANSLATE_X_BY_MODE: Record<SermonUiMode, string> = {
  prep: '0%',
  classic: '-33.333333%',
  raw: '-66.666667%',
};

type PrepStepId =
  | 'spiritual'
  | 'textContext'
  | 'exegeticalPlan'
  | 'mainIdea'
  | 'goals'
  | 'thesis'
  | 'homileticPlan';

const PREP_STEP_IDS: PrepStepId[] = [
  'spiritual',
  'textContext',
  'exegeticalPlan',
  'mainIdea',
  'goals',
  'thesis',
  'homileticPlan',
];

const calculateThoughtsPerSermonPoint = (sermon: Sermon | null) => {
  if (!sermon || !sermon.thoughts || !sermon.outline) return {};
  const counts: Record<string, number> = {};
  sermon.thoughts.forEach(thought => {
    if (thought.outlinePointId) {
      counts[thought.outlinePointId] = (counts[thought.outlinePointId] || 0) + 1;
    }
  });
  return counts;
};

const getPrepCompleteness = (prepDraft: Preparation | undefined) => {
  const isTextContextDone = Boolean(
    prepDraft?.textContext?.readWholeBookOnceConfirmed &&
    (prepDraft?.textContext?.contextNotes || '').trim().length > 0 &&
    (prepDraft?.textContext?.repeatedWords && prepDraft.textContext.repeatedWords.length > 0)
  );

  const isSpiritualDone = Boolean(prepDraft?.spiritual?.readAndPrayedConfirmed);

  const isExegeticalPlanDone = Boolean(
    prepDraft?.exegeticalPlan && prepDraft.exegeticalPlan.length > 0 &&
    prepDraft.exegeticalPlan.some(node =>
      (node.title || '').trim().length > 0 ||
      (node.children && node.children.some(child => (child.title || '').trim().length > 0))
    ) &&
    prepDraft?.authorIntent && prepDraft.authorIntent.trim().length > 0
  );

  const isMainIdeaDone = Boolean(
    prepDraft?.mainIdea?.contextIdea && prepDraft.mainIdea.contextIdea.trim().length > 0 &&
    prepDraft?.mainIdea?.textIdea && prepDraft.mainIdea.textIdea.trim().length > 0 &&
    prepDraft?.mainIdea?.argumentation && prepDraft.mainIdea.argumentation.trim().length > 0
  );

  const isGoalsDone = Boolean(
    (prepDraft?.timelessTruth || '').trim().length > 0 &&
    (prepDraft?.preachingGoal?.statement || '').trim().length > 0
  );

  const isThesisDone = Boolean(
    (prepDraft?.thesis?.exegetical || '').trim().length > 0 &&
    (prepDraft?.thesis?.homiletical || '').trim().length > 0 &&
    (prepDraft?.thesis?.oneSentence || '').trim().length > 0
  );

  const isHomileticPlanDone = Boolean(
    (prepDraft?.homileticPlan?.modernTranslation || '').trim().length > 0 &&
    ((prepDraft?.homileticPlan?.sermonPlan || []).filter(p => (p.title || '').trim().length > 0).length >= 2)
  );

  return {
    isSpiritualDone,
    isTextContextDone,
    isExegeticalPlanDone,
    isMainIdeaDone,
    isGoalsDone,
    isThesisDone,
    isHomileticPlanDone
  };
};

export default function SermonPage() {
  const id = useRouteId();
  return (
    <DataDocumentProvider resource={{ collection: 'sermons', id }} options={{ slot: SERMON_WORKSPACE_SLOT, readOnlyCopy: true }}>
      {/* One door for outline writes on this page (the page outline and the structure editor alike). */}
      <EngineStructureWriterProvider sermonId={id}>
        <SermonPageContent id={id} />
      </EngineStructureWriterProvider>
    </DataDocumentProvider>
  );
}

function SermonPageContent({ id }: { id: string }) {
  const core = useSermonCoreDataDocument(id);
  const engineThoughts = useSermonThoughtsDataDocument(id);
  const thoughtCheckpoint = engineThoughts.state?.checkpoint;
  const isOnline = useOnlineStatus();
  const sermon = useMemo(() => core.data ? ({ ...core.data, id, thoughts: core.data.thoughts ?? [] } as unknown as Sermon) : null, [core.data, id]);
  const reviewThoughtIndex = sermon && core.reviewThoughtId
    ? sermon.thoughts.findIndex(thought => thought.id === core.reviewThoughtId) : -1;
  const loading = core.loading;
  const awaitingFirstAnswer = core.loading;
  const { user } = useAuth();
  const thoughtPlacementComparison = useThoughtPlacementComparison(thoughtCheckpoint, user?.uid ?? null, sermon);
  const thoughtTagComparison = useThoughtTagComparison(thoughtCheckpoint, user?.uid ?? null, id);
  const thoughtComparison = thoughtPlacementComparison ?? thoughtTagComparison;
  const thoughtOwnsDocumentStatus = Boolean(thoughtPlacementComparison && !core.syncSubject);
  const { series } = useSeries(user?.uid || null);
  /**
   * THE ONE RECORDER THAT ASKED NOTHING AT ALL.
   *
   * Every other microphone in the app at least asked about the transcription allowance; this
   * one — the "new recording" button on the sermon screen, the most used control there is —
   * had no gate whatsoever. Past the limit it stayed bright, took the dictation, and handed
   * back a refusal for a rule the screen never showed.
   */
  const { blocked: usageBlocked, blockedLabelKey: usageBlockedLabelKey } = useAiUsage();
  const dictationBlocked = usageBlocked('dictation');
  const dictationBlockedKey = usageBlockedLabelKey('dictation');
  const isReadOnly = core.isReadOnly;
  const awaitingStructureChoice = !isReadOnly && !core.syncSubject && structureChoicePending(core);

  const router = useRouter();
  const pathname = useShellPathname();
  const searchParams = useSearchParams();
  const modeParam = searchParams?.get('mode');
  const [uiMode, setUiMode] = useState<SermonUiMode>(() => getInitialUiMode(modeParam, id as string));
  /**
   * The mode the strip has finished sliding to. The three panes stand in one row, so the row is as
   * tall as the tallest pane — a short mode left a long empty scroll under it
   * (BUG-20261119-sermon-mode-track-keeps-tallest-height). A pane that is neither shown nor sliding
   * out folds to no height; it stays mounted, so its editors keep their state.
   */
  const [settledMode, setSettledMode] = useState<SermonUiMode>(uiMode);
  useEffect(() => {
    const timer = setTimeout(() => setSettledMode(uiMode), 900);
    return () => clearTimeout(timer);
  }, [uiMode]);
  const paneClass = (mode: SermonUiMode) => `basis-1/3 shrink-0 overflow-x-clip ${uiMode !== mode && settledMode !== mode ? 'h-0 overflow-y-hidden' : ''}`;

  const { t } = useTranslation();
  const sermonRef = useRef<Sermon | null>(sermon);
  const prepDraft = core.preparation;
  const [classicPortal, setClassicPortal] = useState<HTMLDivElement | null>(null);
  const [prepPortal, setPrepPortal] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    sermonRef.current = sermon;
  }, [sermon]);

  useEffect(() => {
    const mode = parseUiMode(modeParam) ?? getSavedUiMode(id as string) ?? 'classic';
    setUiMode(mode);

    if (typeof window !== 'undefined') {
      localStorage.setItem(`sermon-${id}-mode`, mode);
    }
  }, [modeParam, id]);

  // One answer of the homiletical thesis, keeping the other answers (BUG-20261011-thesis-answers-save-nowhere).

  const { allTags } = useTags(sermon?.userId);
  const allowedTags = useMemo(
    () => allTags.map((tag) => ({ name: tag.name, color: tag.color })),
    [allTags]
  );

  const [isProcessing, setIsProcessing] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  // Kept as words: the recorder says them in the language on screen.
  const [transcriptionError, setTranscriptionError] = useState<FailureWords | null>(null);
  const [editingModalData, setEditingModalData] = useState<EditingModalData | null>(null);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [manuallyExpanded, setManuallyExpanded] = useState<Set<PrepStepId>>(new Set());
  const stepRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (uiMode === 'prep' && isFilterOpen) setIsFilterOpen(false);
  }, [uiMode, isFilterOpen]);

  const [isBrainstormOpen, setIsBrainstormOpen] = useState(false);
  const [brainstormSuggestion, setBrainstormSuggestion] = useState<BrainstormSuggestion | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  const {
    filteredThoughts,
    activeCount,
    viewFilter,
    setViewFilter,
    structureFilter,
    setStructureFilter,
    tagFilters,
    toggleTagFilter,
    resetFilters,
    sortOrder,
    setSortOrder,
  } = useThoughtFiltering({
    initialThoughts: sermon?.thoughts ?? [],
    sermonStructure: sermon?.structure,
    sermonThoughtsBySection: sermon?.thoughtsBySection,
    sermonOutline: sermon?.outline
  });

  const filterButtonRef = useRef<HTMLButtonElement>(null);

  const editSessionRef = useRef(0);
  const nextEditSession = useCallback(() => {
    editSessionRef.current += 1;
    return editSessionRef.current;
  }, []);

  const closeEditingModal = useCallback(() => {
    setEditingModalData(null);
  }, []);

  const handleEditThoughtStart = (thought: Thought, index: number) => {
    setEditingModalData({ thought, index, session: nextEditSession() });
  };

  const activeStepId = getActiveStepId(prepDraft) as PrepStepId;

  const isStepExpanded = useCallback((id: PrepStepId) => {
    return id === activeStepId || manuallyExpanded.has(id);
  }, [activeStepId, manuallyExpanded]);

  const toggleStep = useCallback((id: PrepStepId) => {
    if (id === activeStepId) return;
    setManuallyExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, [activeStepId]);

  const prepStepParam = searchParams?.get('prepStep');
  // The address's way in, taken once: a step finished, the sermon saved, never sends the person back to the step the
  // address named, nor opens it again after it was closed (BUG-20261027-plan-scrolls-back-to-section).
  const prepWayIn = useWayInOnce();
  useEffect(() => {
    const target = prepStepParam as PrepStepId | null;
    const wayInKey = target && PREP_STEP_IDS.includes(target) ? `${id}:${target}` : null;
    if (prepWayIn.arriving(wayInKey) && target && wayInKey) {
      if (target !== activeStepId && !manuallyExpanded.has(target)) {
        setManuallyExpanded(prev => new Set(prev).add(target));
      }
      const timer = setTimeout(() => {
        const el = stepRefs.current[target!];
        if (el && typeof el.scrollIntoView === 'function') {
          prepWayIn.take(wayInKey);
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 50);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepStepParam, activeStepId]);

  /**
   * The server stores a transcribed thought itself, so a result paid for survives the person
   * leaving mid-transcription. On an engine document it lands with its place in the structure
   * in the same command (api/thoughts/route.ts); the open page only reads the document again.
   */
  const placeAudioThought = async () => {
    await core.retry().catch(() => undefined);
  };

  /** A completed take is parked before provider work and stays tied to its original account and sermon. */
  type HeldSermonRecording = { blob: Blob; sermonId: string; ownerId: string; draftId: string };
  const recordingOwner = useMemo(() => ({ ownerId: user?.uid, sermonId: sermon?.id, held: null as HeldSermonRecording | null }), [user?.uid, sermon?.id]);
  const currentRecordingOwner = useRef(recordingOwner); currentRecordingOwner.current = recordingOwner;
  const recordingPageMounted = useRef(false);
  useEffect(() => { recordingPageMounted.current = true; return () => { recordingPageMounted.current = false; }; }, []);
  useEffect(() => { setIsProcessing(false); setTranscriptionError(null); setRetryCount(0); }, [recordingOwner]);
  const recordingIsCurrent = () => recordingPageMounted.current && currentRecordingOwner.current === recordingOwner;
  const releaseRecording = async (held: HeldSermonRecording) => {
    await deleteRecordingDraft(held.draftId, held.ownerId);
    if (recordingOwner.held === held) recordingOwner.held = null;
  };
  const transcribeHeld = async (held: HeldSermonRecording, attempt: number): Promise<boolean> => {
    // In work until this attempt ends: the «unfinished recording» card does not offer it meanwhile.
    const releaseWork = await claimRecordingDraftWork(held.draftId);
    if (!releaseWork) return false;
    recordingOwner.held = held;
    let preserving = true;
    try {
      await saveRecordingDraft({ id: held.draftId, ownerId: held.ownerId, blob: held.blob,
        mimeType: held.blob.type || 'audio/webm', context: 'sermon', contextId: held.sermonId });
      preserving = false;
      if (!recordingIsCurrent()) return false;
      await createAudioThought(held.blob, held.sermonId, attempt, 3, undefined, undefined, { id: held.draftId });
      await releaseRecording(held).catch(() => undefined);
      if (recordingIsCurrent()) {
        await placeAudioThought();
        toast.success(t('manualThought.addedSuccess'));
      }
      return true;
    } catch (error) {
      logFailureOnce(error, 'transcribeHeld: Recording error:');
      if (recordingIsCurrent()) setTranscriptionError(preserving ? { key: 'audio.draft.saveFailed' }
        : ranOutOfTime(error) ? { key: 'errors.aiOutOfTimeAudio' } : transcriptionFailureWords(error, 'errors.audioProcessing'));
      return false;
    } finally {
      await releaseWork();
    }
  };
  const handleNewRecording = async (audioBlob: Blob) => {
    if (!sermon || !user?.uid) return;
    const held = { blob: audioBlob, sermonId: sermon.id, ownerId: user.uid, draftId: newClientId() };
    setIsProcessing(true); setTranscriptionError(null); setRetryCount(0);
    try { await transcribeHeld(held, 0); }
    finally { if (recordingIsCurrent()) setIsProcessing(false); }
  };
  const handleRetryTranscription = async () => {
    const held = recordingOwner.held;
    if (!held || isProcessing) return;
    setIsProcessing(true);
    const attempt = retryCount + 1; setRetryCount(attempt); setTranscriptionError(null);
    try { if (await transcribeHeld(held, attempt)) { if (recordingIsCurrent()) setRetryCount(0); } }
    finally { if (recordingIsCurrent()) setIsProcessing(false); }
  };
  const handleClearError = () => { setTranscriptionError(null); setRetryCount(0); };
  const handleDiscardRecording = async () => { if (recordingOwner.held) await releaseRecording(recordingOwner.held); };
  const resendParkedRecording = async (_audioBlob: Blob, draft: import('@/utils/recordingDraftStore').RecordingDraft): Promise<boolean> => {
    if (!sermon || draft.ownerId !== user?.uid || draft.context !== 'sermon' || draft.contextId !== sermon.id) return false;
    const held = { blob: draft.blob, sermonId: sermon.id, ownerId: draft.ownerId!, draftId: draft.id };
    setIsProcessing(true); setTranscriptionError(null);
    try { return await transcribeHeld(held, 0); }
    finally { if (recordingIsCurrent()) setIsProcessing(false); }
  };

  // Reusable renderers moved after all hooks
  const renderClassicContent = (options?: { withBrainstorm?: boolean, portalRef?: React.Ref<HTMLDivElement> }) => (
    <ClassicThoughtsPanel
      withBrainstorm={options?.withBrainstorm}
      portalRef={options?.portalRef}
      isClassicMode={uiMode === 'classic'}
      activeCount={activeCount}
      totalThoughts={sermon?.thoughts?.length ?? 0}
      isFilterOpen={isFilterOpen}
      setIsFilterOpen={setIsFilterOpen}
      viewFilter={viewFilter}
      setViewFilter={setViewFilter}
      structureFilter={structureFilter}
      setStructureFilter={setStructureFilter}
      tagFilters={tagFilters}
      toggleTagFilter={toggleTagFilter}
      resetFilters={resetFilters}
      sortOrder={sortOrder}
      setSortOrder={setSortOrder}
      allowedTags={allowedTags}
      filterButtonRef={filterButtonRef}
      isBrainstormOpen={isBrainstormOpen}
      setIsBrainstormOpen={setIsBrainstormOpen}
      sermonId={sermon?.id}
      brainstormSuggestion={brainstormSuggestion}
      setBrainstormSuggestion={setBrainstormSuggestion}
      filteredThoughts={filteredThoughts}
      sermonOutline={sermon?.outline}
      sermonStructure={sermon?.structure ?? sermon?.thoughtsBySection}
      onDelete={id => { void engineThoughts.deleteThought(id).catch(() => undefined); }}
      onEditStart={handleEditThoughtStart}
      onThoughtOutlinePointChange={async (thought, outlinePointId, subPointId) => {
        await engineThoughts.setThoughtPlacement(thought, outlinePointId ?? null, subPointId ?? null).catch(() => undefined);
      }}
      isReadOnly={isReadOnly}
      sermon={sermon}
      scratchNotes={sermon?.scratch}
      onOpenScratch={() => router.push(getSermonModeUrl(pathname, 'raw', searchParams?.toString()), { scroll: false })}
    />
  );

  const renderRawContent = () => <EngineScratchWorkspace sermonId={sermon!.id} isReadOnly={isReadOnly} headerCopies={core.headerCopies} />;

  const renderPrepContent = () => {
    const {
      isSpiritualDone,
      isTextContextDone,
      isExegeticalPlanDone,
      isMainIdeaDone,
      isGoalsDone,
      isThesisDone,
      isHomileticPlanDone
    } = getPrepCompleteness(prepDraft);

    const prepStepConfigs: Array<{
      id: PrepStepId;
      stepNumber: number;
      title: string;
      icon: ReactNode;
      done: boolean;
    }> = [
      {
        id: 'spiritual',
        stepNumber: 1,
        title: t('wizard.steps.spiritual.title') as string,
        icon: <Sparkles className={`${UI_COLORS.accent.text} dark:${UI_COLORS.accent.darkText} w-4 h-4`} />,
        done: isSpiritualDone,
      },
      {
        id: 'textContext',
        stepNumber: 2,
        title: t('wizard.steps.textContext.title') as string,
        icon: <BookOpen className={`${UI_COLORS.accent.text} dark:${UI_COLORS.accent.darkText} w-4 h-4`} />,
        done: isTextContextDone,
      },
      {
        id: 'exegeticalPlan',
        stepNumber: 3,
        title: t('wizard.steps.exegeticalPlan.title') as string,
        icon: <BookOpen className={`${UI_COLORS.accent.text} dark:${UI_COLORS.accent.darkText} w-4 h-4`} />,
        done: isExegeticalPlanDone,
      },
      {
        id: 'mainIdea',
        stepNumber: 4,
        title: t('wizard.steps.mainIdea.title') as string,
        icon: <BookOpen className={`${UI_COLORS.accent.text} dark:${UI_COLORS.accent.darkText} w-4 h-4`} />,
        done: isMainIdeaDone,
      },
      {
        id: 'goals',
        stepNumber: 5,
        title: t('wizard.steps.goals.title') as string,
        icon: <BookOpen className={`${UI_COLORS.accent.text} dark:${UI_COLORS.accent.darkText} w-4 h-4`} />,
        done: isGoalsDone,
      },
      {
        id: 'thesis',
        stepNumber: 6,
        title: t('wizard.steps.thesis.title') as string,
        icon: <BookOpen className={`${UI_COLORS.accent.text} dark:${UI_COLORS.accent.darkText} w-4 h-4`} />,
        done: isThesisDone,
      },
      {
        id: 'homileticPlan',
        stepNumber: 7,
        title: t('wizard.steps.homileticPlan.title') as string,
        icon: <BookOpen className={`${UI_COLORS.accent.text} dark:${UI_COLORS.accent.darkText} w-4 h-4`} />,
        done: isHomileticPlanDone,
      },
    ];

    const confirmationHistory = (confirmation: PreparationConfirmation, current: boolean) => {
      const generation = core.confirmed?.metadata?.generation;
      if (!user?.uid || !id || !generation) return null;
      return <DocumentFieldHistory key={JSON.stringify([user.uid, id, generation, confirmation])}
        session={{ owner: user.uid, sermonId: id, generation, field: 'preparation-confirmation', confirmation,
          restore: checked => core.setPreparationConfirmation(confirmation, checked) }}
        current={current} disabled={isReadOnly || core.status?.phase === 'conflict'} />;
    };
    const prepStepContentById: Record<PrepStepId, ReactNode> = {
      spiritual: (
        <SpiritualStepContent
          prepDraft={prepDraft}
          setPrepDraft={() => undefined}
          savePreparation={next => core.setPreparationConfirmation('readAndPrayedConfirmed', Boolean(next.spiritual?.readAndPrayedConfirmed))}
          formatSuperscriptVerses={formatSuperscriptVerses}
          confirmationHistory={confirmationHistory('readAndPrayedConfirmed', isSpiritualDone)}
        />
      ),
      textContext: (
        <TextContextStepContent
          fields={core.textContextFields}
          readWholeBookOnceConfirmed={Boolean(prepDraft?.textContext?.readWholeBookOnceConfirmed)}
          onToggleReadWholeBookOnce={(checked) => core.setPreparationConfirmation('readWholeBookOnceConfirmed', checked)}
          confirmationHistory={confirmationHistory('readWholeBookOnceConfirmed', Boolean(prepDraft?.textContext?.readWholeBookOnceConfirmed))}
        />
      ),
      exegeticalPlan: (
        <ExegeticalPlanStepContent
          key={JSON.stringify([sermon?.userId, id])}
          subject={JSON.stringify([sermon?.userId, id])}
          value={prepDraft?.exegeticalPlan || []}
          // Each plan edit goes straight into the document, which saves and merges it.
          onEdit={(edit, nodeId) => core.editPreparation(prep => ({ ...prep, exegeticalPlan: edit(prep.exegeticalPlan ?? []) }), 'draft', nodeId)}
          onCommitRemoval={(edit, nodeId) => core.editPreparation(prep => ({ ...prep, exegeticalPlan: edit(prep.exegeticalPlan ?? []) }), 'commit', nodeId)}
          onRetryRemoval={core.save}
          authorIntentField={core.authorIntentField}
          pointHistory={user?.uid && id && core.confirmed?.metadata?.generation && <ExegeticalPointHistory
            key={JSON.stringify([user.uid, id, core.confirmed.metadata.generation])}
            owner={user.uid} sermonId={id} generation={core.confirmed.metadata.generation}
            disabled={isReadOnly || core.status?.phase === 'conflict'} onRestore={core.restorePoint}
          />}
          sermonId={sermon?.id}
          sourceNoteIds={sermon?.sourceNoteIds}
        />
      ),
      mainIdea: (
        <MainIdeaStepContent
          contextIdea={core.mainIdeaFields.contextIdea}
          textIdea={core.mainIdeaFields.textIdea}
          argumentation={core.mainIdeaFields.argumentation}
        />
      ),
      goals: (
        <GoalsStepContent
          timelessTruth={core.goalFields.timelessTruth}
          christConnection={core.goalFields.christConnection}
          goalStatement={core.goalFields.statement}
          goalType={core.goalFields.type}
          goalTypeHistory={user?.uid && id && core.confirmed?.metadata?.generation && <DocumentFieldHistory
            key={JSON.stringify([user.uid, id, core.confirmed.metadata.generation])}
            session={{ owner: user.uid, sermonId: id, generation: core.confirmed.metadata.generation, field: 'goal-type', restore: core.goalFields.type.save }}
            current={core.goalFields.type.value}
            disabled={isReadOnly || !core.goalFields.type.ready || core.goalFields.type.dirty || core.goalFields.type.busy || Boolean(core.goalFields.type.decision)}
          />}
        />
      ),
      thesis: (
        <ThesisStepContent fields={core.thesisFields} />
      ),
      homileticPlan: (
        <HomileticPlanStepContent
          modernTranslation={core.modernTranslationField}
          planFields={core.homileticPlanFields}
        />
      ),
    };

    return (
      <div className="space-y-4 sm:space-y-6">
        {prepStepConfigs.map((step) => (
          <PrepStepCard
            key={step.id}
            stepId={step.id}
            stepNumber={step.stepNumber}
            title={step.title}
            icon={step.icon}
            isActive={activeStepId === step.id}
            isExpanded={isStepExpanded(step.id)}
            onToggle={() => toggleStep(step.id)}
            stepRef={(el) => { stepRefs.current[step.id] = el; }}
            done={step.done}
          >
            <fieldset className="min-w-0" disabled={isReadOnly}>{prepStepContentById[step.id]}</fieldset>
          </PrepStepCard>
        ))}
      </div>
    );
  };

  // Wait only while an answer can still arrive on its own — see awaitingFirstAnswer.
  // The old test (`!sermon && !error`) also covered a PAUSED and a DISABLED query,
  // neither of which ever settles, which is how this page kept showing placeholders
  // forever and made the branch below it unreachable.
  if (loading || awaitingFirstAnswer) {
    return <SermonDetailSkeleton />;
  }

  // Same rule the app nav reads to hide the sermon mode switcher — see `sermonIsMissing`.
  if (sermonIsMissing(sermon, { loading, awaitingFirstAnswer })) {
    const settledDeletion = core.status?.phase === 'deleted' && !core.status.hasForeignChange;
    return (
      <div className="space-y-4 py-8">
        <DataSyncStatus subject={core.syncSubject ?? core.recoveryIdentity} status={settledDeletion ? null : core.status} error={core.error} errorWords={core.errorWords}
          onKeepLocal={core.keepLocal} onAcceptRemote={core.acceptRemote} onRetry={core.retry} />
        {settledDeletion && <EngineScratchWorkspace sermonId={id} isReadOnly recoveryOnly />}
        {typeof id === 'string' && <UnsentWindowWords resource={{ collection: 'sermons', id }} />}
        <div className="p-6 bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 text-center">
          <h2 className="text-xl font-semibold mb-2">
            {isOnline ? t('sermon.notFound') : t('sermon.unavailableOffline')}
          </h2>
          {/* The label says "back to the list", so it has to lead to the list of sermons
              — it pointed at the dashboard, which is a different screen entirely. */}
          <Link href="/sermons" className="text-blue-600 dark:text-blue-400 hover:underline">
            {t('sermon.backToList')}
          </Link>
        </div>
      </div>
    );
  }

  const thoughtsPerSermonPoint = calculateThoughtsPerSermonPoint(sermon);
  const canonicalStructure = sermon ? canonicalizeStructure(sermon) : { introduction: [], main: [], conclusion: [], ambiguous: [] };
  const tagCounts = {
    [STRUCTURE_TAGS.INTRODUCTION]: canonicalStructure.introduction.length,
    [STRUCTURE_TAGS.MAIN_BODY]: canonicalStructure.main.length,
    [STRUCTURE_TAGS.CONCLUSION]: canonicalStructure.conclusion.length,
  };
  const hasInconsistentThoughts = sermonHasInconsistentThoughts(sermon);

  return (
    // A reference in a thought, or the sermon's verse, opens over the page; the Bible is one press away from the window.
    <ScriptureLinksInWindow writtenIn={sermonLanguage(sermon)}>
    <div className="space-y-4 sm:space-y-6 pb-4 sm:pb-8">
      {/* No top padding: the page frame under the breadcrumbs already gives it. */}
      <SermonHeader sermon={sermon} series={series} editor={{
        subject: core.syncSubject ?? core.recoveryIdentity, values: core.coreValues, isReadOnly: core.isReadOnly,
        status: thoughtOwnsDocumentStatus ? null : core.status, comparison: thoughtOwnsDocumentStatus ? undefined : core.syncComparison,
        error: thoughtOwnsDocumentStatus ? null : core.error, errorWords: thoughtOwnsDocumentStatus ? undefined : core.errorWords,
        titleForm: core.titleBinding, verseForm: core.verseBinding, recovery: core.headerRecovery,
        keepLocal: core.keepLocal, acceptRemote: core.acceptRemote, retry: core.retry,
        openReviewThought: !thoughtOwnsDocumentStatus && reviewThoughtIndex >= 0
          ? () => handleEditThoughtStart(sermon.thoughts[reviewThoughtIndex], reviewThoughtIndex) : undefined,
      }} dates={<EnginePreachDateChips sermonId={sermon.id} />} />
      {thoughtComparison && <DataSyncStatus subject={engineThoughts.recoveryIdentity} status={engineThoughts.status}
        error={engineThoughts.error} errorWords={engineThoughts.errorWords} comparison={thoughtComparison} onRetry={engineThoughts.retry}
        onKeepLocal={() => engineThoughts.keepLocal(thoughtCheckpoint)} onAcceptRemote={() => engineThoughts.acceptRemote(thoughtCheckpoint)} />}
      <LegacyPreparationRecovery owner={user?.uid ?? null} confirmed={core.confirmed} />
      {/* Thought counts belong to the thought rooms; «Наброски» sorts raw notes and shows its own plan. */}
      {uiMode !== 'raw' && (
        <div className="lg:hidden">
          <StructureStats
            sermon={sermon!}
            tagCounts={tagCounts}
            totalThoughts={sermon?.thoughts?.length ?? 0}
            hasInconsistentThoughts={hasInconsistentThoughts}
          />
        </div>
      )}

      {uiMode !== 'raw' && sermon && (
        <RecordingDraftBanner
          context="sermon"
          contextId={sermon.id}
          sourceOwnerId={sermon.userId}
          onResend={resendParkedRecording}
          isProcessing={isProcessing}
          className="mb-2"
        />
      )}
      {uiMode !== 'raw' && (
        <AudioRecorderPortalBridge
          key={JSON.stringify([user?.uid, sermon?.id])}
          RecorderComponent={AudioRecorder}
          portalTarget={uiMode === 'prep' ? prepPortal : classicPortal}
          onRecordingComplete={handleNewRecording}
          isProcessing={isProcessing}
          onRetry={handleRetryTranscription}
          retryCount={retryCount}
          maxRetries={3}
          transcriptionError={transcriptionError}
          onClearError={handleClearError}
          onDiscardRecording={handleDiscardRecording}
          hideKeyboardShortcuts={uiMode === 'prep'}
          isReadOnly={isReadOnly}
          isRecorderDisabled={dictationBlocked}
          recorderTitle={dictationBlocked && dictationBlockedKey ? t(dictationBlockedKey) : undefined}
          onOpenCreateModal={() => setIsCreateModalOpen(true)}
          manualThoughtTitle={t('manualThought.addManual')}
        />
      )}

      <div className="relative -mx-2 px-2 py-1 sm:-mx-3 sm:px-3">
        {/* Keep editors mounted, but never scroll the mode strip to an offscreen control. It clips sideways only, where the
            other modes stand: clipped below too, it cut every list and menu opened near the foot of the page (2026-12-19). */}
        <div className="overflow-x-clip">
          <motion.div
            className="flex"
            initial={false}
            animate={{ x: PANE_TRANSLATE_X_BY_MODE[uiMode] }}
            transition={{ type: 'spring', stiffness: 220, damping: 26, mass: 0.9 }}
            onAnimationComplete={() => setSettledMode(uiMode)}
            style={{ width: '300%', willChange: 'transform' }}
          >
          {/* Clip each pane horizontally so offscreen card shadows cannot bleed into its neighbor. */}
          <div className={paneClass('prep')} aria-hidden={uiMode !== 'prep' || undefined} inert={uiMode !== 'prep'}>
            <div className={`grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-8`}>
              <div className="order-2 lg:order-1 lg:col-span-2">
                {renderPrepContent()}
              </div>
              <div className="order-1 lg:order-2 space-y-6">
                {renderClassicContent({ withBrainstorm: false, portalRef: setPrepPortal })}
              </div>
            </div>
          </div>

          <div className={paneClass('classic')} aria-hidden={uiMode !== 'classic' || undefined} inert={uiMode !== 'classic'}>
            <div className={`grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-8`}>
              <div className="order-2 lg:order-1 lg:col-span-2">
                {renderClassicContent({ portalRef: setClassicPortal })}
              </div>
              <div className="order-1 lg:order-2 space-y-6">
                <div className="hidden lg:block">
                  <StructureStats
                    sermon={sermon!}
                    tagCounts={tagCounts}
                    totalThoughts={sermon?.thoughts?.length ?? 0}
                    hasInconsistentThoughts={hasInconsistentThoughts}
                  />
                </div>
                {awaitingStructureChoice && (
                  <p role="status" className="mb-2 text-sm font-medium">{t('structure.answerBeforeEditing')}</p>
                )}
                <SermonOutline
                  sermon={sermon!}
                  thoughtsPerSermonPoint={thoughtsPerSermonPoint}
                  isReadOnly={isReadOnly || awaitingStructureChoice}
                />
                {/* On an engine document the insights route stores the result itself; the page reads it back. */}
                {sermon && !isReadOnly && <KnowledgeSection sermon={sermon} updateSermon={() => { void core.retry().catch(() => undefined); }} />}
              </div>
            </div>
          </div>

          <div className={paneClass('raw')} aria-hidden={uiMode !== 'raw' || undefined} inert={uiMode !== 'raw'}>
            {renderRawContent()}
          </div>
          </motion.div>
        </div>
      </div>
      {(editingModalData || isCreateModalOpen) && <EngineThoughtModal
        key={editingModalData?.session ?? 'create'} sermonId={id} thoughtId={editingModalData?.thought.id}
        allowedTags={allowedTags} onClose={() => { closeEditingModal(); setIsCreateModalOpen(false); }} />}
    </div>
    </ScriptureLinksInWindow>
  );
}
