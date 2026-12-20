import React, { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { ScriptureLinks } from "@/components/bible/ScriptureLinks";
import { VerseSheet, type SheetReference } from "@/components/bible/VerseSheet";
import ScriptureOpening from "@/components/common/ScriptureOpening";
import PlanMarkdown from "@/components/plan/PlanMarkdown";
import { PlanPartColors } from "@/components/plan/PlanPartNames";
import { useAppLocale } from "@/hooks/useAppLocale";
import { TimerPhase } from "@/types/TimerState";
import { textLanguage, type AppLocale } from "@/utils/appLocale";
import { verseReferences } from "@/utils/bibleLink";

import {
  MARKDOWN_SECTION_VARIANT_CLASSES,
  SECTION_NAMES,
  SECTION_TONE_CLASSES,
  TRANSLATION_KEYS,
  TRANSLATION_SECTIONS_CONCLUSION,
  TRANSLATION_SECTIONS_MAIN,
} from "./constants";
import PreachingThoughtsBody from "./PreachingThoughtsBody";

import type { CombinedPlan, PlanTimerState, SermonSectionKey } from "./types";
import type { PreachingThoughts } from "@/utils/thoughtsForPreaching";

const MarkdownRenderer = ({
  markdown,
  section,
}: {
  markdown: string;
  section?: SermonSectionKey;
}) => {
  const sectionVariantClass = section ? MARKDOWN_SECTION_VARIANT_CLASSES[section] : "";

  return (
    <PlanMarkdown markdown={markdown} className={`prose prose-sm md:prose-base dark:prose-invert max-w-none prose-scaled ${sectionVariantClass}`} />
  );
};

export interface FullPlanContentProps {
  /** Whose plan it is: the names of its parts wear the colours of that person's tags. */
  ownerId?: string;
  sermonTitle?: string;
  sermonVerse?: string;
  combinedPlan: CombinedPlan;
  t: (key: string, options?: Record<string, unknown>) => string;
  timerState?: PlanTimerState | null;
  isPreachingMode?: boolean;
  noContentText: string;
  /** What stays in sight above the verse window while it is open: the preaching timer bar. */
  keepVisibleTop?: RefObject<HTMLElement | null>;
  /** The sermon's language (`sermonLanguage`): its words decide a book Russian and Ukrainian write alike. */
  sermonWrittenIn?: AppLocale | null;
  /** Preaching from the thoughts: each part shows these instead of the plan's text. */
  thoughts?: PreachingThoughts | null;
}

export default function FullPlanContent({
  ownerId,
  sermonTitle,
  sermonVerse,
  combinedPlan,
  t,
  timerState,
  isPreachingMode,
  noContentText,
  keepVisibleTop,
  sermonWrittenIn = null,
  thoughts = null,
}: FullPlanContentProps) {
  // The sermon's verse opens over the plan: preaching, its timer and the place in the plan stay as they are.
  const { locale } = useAppLocale();
  const [verse, setVerse] = useState<SheetReference | null>(null);
  // The sermon's language, else the plan's own, for a reference Russian and Ukrainian write alike ("1Цар").
  const written = sermonWrittenIn ?? textLanguage([sermonTitle ?? "", sermonVerse ?? "", combinedPlan.introduction, combinedPlan.main, combinedPlan.conclusion].join("\n"));
  // Read once per verse, not on every tick of the preaching timer that redraws this view.
  const versePlaces = useMemo(() => (sermonVerse ? verseReferences(sermonVerse, { locale, written }) : []), [sermonVerse, locale, written]);
  const checkPhaseCompleted = useCallback((phase: TimerPhase, currentPhase: TimerPhase): boolean => {
    const phaseOrder: TimerPhase[] = ["introduction", "main", "conclusion", "finished"];
    const phaseIndex = phaseOrder.indexOf(phase);
    const currentIndex = phaseOrder.indexOf(currentPhase);
    return phaseIndex < currentIndex;
  }, []);

  const [completingPhase, setCompletingPhase] = useState<TimerPhase | null>(null);
  const prevTimerStateRef = useRef<{
    currentPhase: TimerPhase;
    phaseProgress: number;
    totalProgress: number;
  } | null>(null);

  useEffect(() => {
    if (
      timerState &&
      prevTimerStateRef.current &&
      timerState.currentPhase !== prevTimerStateRef.current.currentPhase &&
      checkPhaseCompleted(prevTimerStateRef.current.currentPhase, timerState.currentPhase)
    ) {
      setCompletingPhase(prevTimerStateRef.current.currentPhase);
      const timer = setTimeout(() => {
        setCompletingPhase(null);
      }, 300);
      return () => clearTimeout(timer);
    }
    prevTimerStateRef.current = timerState || null;
  }, [timerState, checkPhaseCompleted]);

  const getProgressClipPath = useCallback((phase: TimerPhase): string => {
    if (!timerState) return "inset(0 0 100% 0)";

    const byPhase = timerState.phaseProgressByPhase;
    const value = phase === "introduction"
      ? byPhase.introduction
      : phase === "main"
        ? byPhase.main
        : byPhase.conclusion;
    const progressPercent = Math.min(Math.max(value, 0), 1) * 100;
    const hideFromBottom = 100 - progressPercent;
    return `inset(0 0 ${hideFromBottom}% 0)`;
  }, [timerState]);

  const getProgressOverlayClasses = useCallback((phase: Exclude<TimerPhase, "finished">): string => {
    const baseClasses = "progress-overlay";

    if (phase === "introduction") {
      return `${baseClasses} progress-overlay-introduction${completingPhase === "introduction" ? " completing" : ""}`;
    }
    if (phase === "main") {
      return `${baseClasses} progress-overlay-main${completingPhase === "main" ? " completing" : ""}`;
    }
    return `${baseClasses} progress-overlay-conclusion${completingPhase === "conclusion" ? " completing" : ""}`;
  }, [completingPhase]);

  const getProgressOverlayStyles = useCallback((phase: TimerPhase): React.CSSProperties => {
    if (!timerState) return {};

    const currentPhase = timerState.currentPhase;
    const isCompleted = (
      (phase === "introduction" && ["main", "conclusion", "finished"].includes(currentPhase)) ||
      (phase === "main" && ["conclusion", "finished"].includes(currentPhase)) ||
      (phase === "conclusion" && currentPhase === "finished")
    );

    if (isCompleted) {
      const isCompleting = completingPhase === phase;
      return {
        transition: "none",
        animation: isCompleting ? "progressFill 0s ease-out forwards" : "none",
      };
    }

    return {};
  }, [timerState, completingPhase]);

  const getProgressAriaAttributes = useCallback((phase: TimerPhase) => {
    if (!timerState) return {};

    const byPhase = timerState.phaseProgressByPhase;
    const value = phase === "introduction"
      ? byPhase.introduction
      : phase === "main"
        ? byPhase.main
        : byPhase.conclusion;
    const progressValue = Math.round(Math.min(Math.max(value, 0), 1) * 100);

    let ariaLabel = "";
    switch (phase) {
      case "introduction":
        ariaLabel = t("plan.progress.introduction", { defaultValue: "Introduction progress: {progress}% complete" });
        break;
      case "main":
        ariaLabel = t("plan.progress.main", { defaultValue: "Main part progress: {progress}% complete" });
        break;
      case "conclusion":
        ariaLabel = t("plan.progress.conclusion", { defaultValue: "Conclusion progress: {progress}% complete" });
        break;
    }

    return {
      role: "progressbar",
      "aria-valuenow": progressValue,
      "aria-valuemin": 0,
      "aria-valuemax": 100,
      "aria-label": ariaLabel.replace("{progress}", progressValue.toString()),
    };
  }, [timerState, t]);

  const introductionToneClasses = SECTION_TONE_CLASSES[SECTION_NAMES.INTRODUCTION];
  const mainToneClasses = SECTION_TONE_CLASSES[SECTION_NAMES.MAIN];
  const conclusionToneClasses = SECTION_TONE_CLASSES[SECTION_NAMES.CONCLUSION];
  const sectionTime = (section: SermonSectionKey) => {
    const duration = timerState?.phaseDurations?.[section];
    if (!isPreachingMode || duration === undefined) return null;
    return <span className="ml-4 inline-block whitespace-nowrap text-lg font-medium tabular-nums opacity-80">
      {`${Math.floor(duration / 60).toString().padStart(2, '0')}:${(duration % 60).toString().padStart(2, '0')}`}
    </span>;
  };

  const partBody = (section: SermonSectionKey, whenEmpty: string) => thoughts
    ? <PreachingThoughtsBody section={section} part={thoughts[section]} t={t} />
    : <MarkdownRenderer markdown={combinedPlan[section] || whenEmpty} section={section} />;

  // Every reference in the plan opens over it, as the sermon's verse does: "Быт. 6:13" mid-sentence too.
  return (
    <PlanPartColors ownerId={ownerId}>
    <ScriptureLinks onOpen={setVerse} writtenIn={written}>
      {sermonTitle && isPreachingMode && (
        <div className="mb-4">
          <h1 className="[overflow-wrap:anywhere] text-3xl sm:text-4xl font-bold bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-transparent mb-2">
            {sermonTitle}
          </h1>
        </div>
      )}
      {sermonVerse && (
        <div className={`mb-8 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-md border-l-4 ${introductionToneClasses.border}`}>
          <p className="text-gray-700 dark:text-gray-300 italic text-lg whitespace-pre-line">
            <ScriptureOpening text={sermonVerse} places={versePlaces} />
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
            {t(TRANSLATION_KEYS.COMMON.SCRIPTURE)}
          </p>
        </div>
      )}

      <div data-section={SECTION_NAMES.INTRODUCTION} className={`mb-8 pb-6 border-b-2 ${introductionToneClasses.border} relative overflow-hidden rounded-lg`}>
        {timerState && (
          <div
            className={getProgressOverlayClasses("introduction")}
            style={{
              clipPath: getProgressClipPath("introduction"),
              ...getProgressOverlayStyles("introduction"),
            }}
            {...getProgressAriaAttributes("introduction")}
          />
        )}
        <h2 className={`relative z-10 text-2xl font-bold ${introductionToneClasses.text} mb-4 pb-2 border-b ${introductionToneClasses.border}`}>
          {t(TRANSLATION_KEYS.SECTIONS.INTRODUCTION)}
          {sectionTime("introduction")}
        </h2>
        <div className={`relative z-10 pl-2 border-l-4 ${introductionToneClasses.border} prose-introduction`}>
          {partBody(SECTION_NAMES.INTRODUCTION, t(TRANSLATION_KEYS.NO_CONTENT))}
        </div>
      </div>

      <div data-section={SECTION_NAMES.MAIN} className={`mb-8 pb-6 border-b-2 ${mainToneClasses.border} relative overflow-hidden rounded-lg`}>
        {timerState && (
          <div
            className={getProgressOverlayClasses("main")}
            style={{
              clipPath: getProgressClipPath("main"),
              ...getProgressOverlayStyles("main"),
            }}
            {...getProgressAriaAttributes("main")}
          />
        )}
        <h2 className={`relative z-10 text-2xl font-bold ${mainToneClasses.text} mb-4 pb-2 border-b ${mainToneClasses.border}`}>
          {t(TRANSLATION_SECTIONS_MAIN)}
          {sectionTime("main")}
        </h2>
        <div className={`relative z-10 pl-2 border-l-4 ${mainToneClasses.border} prose-main`}>
          {partBody(SECTION_NAMES.MAIN, noContentText)}
        </div>
      </div>

      <div data-section={SECTION_NAMES.CONCLUSION} className="mb-4 relative overflow-hidden rounded-lg">
        {timerState && (
          <div
            className={getProgressOverlayClasses("conclusion")}
            style={{ clipPath: getProgressClipPath("conclusion") }}
            {...getProgressAriaAttributes("conclusion")}
          />
        )}
        <h2 className={`relative z-10 text-2xl font-bold ${conclusionToneClasses.text} mb-4 pb-2 border-b ${conclusionToneClasses.border}`}>
          {t(TRANSLATION_SECTIONS_CONCLUSION)}
          {sectionTime("conclusion")}
        </h2>
        <div className={`relative z-10 pl-2 border-l-4 ${conclusionToneClasses.border} prose-conclusion`}>
          {partBody(SECTION_NAMES.CONCLUSION, noContentText)}
        </div>
      </div>

      <VerseSheet reference={verse} onClose={() => setVerse(null)} keepVisible={keepVisibleTop ? { top: keepVisibleTop } : undefined} />
    </ScriptureLinks>
    </PlanPartColors>
  );
}
