import React from "react";

import FloatingTextScaleControls from "@/components/FloatingTextScaleControls";
import Breadcrumbs from "@/components/navigation/Breadcrumbs";
import PreachingTimer from "@/components/PreachingTimer";
import { Sermon } from "@/models/models";
import { sermonLanguage } from "@/utils/documentLanguage";
import { FULL_BLEED } from '@/utils/phoneWidth';
import { TOP_BAR_SURFACE } from "@/utils/themeColors";
import { thoughtsForPreaching } from "@/utils/thoughtsForPreaching";

import FullPlanContent from "./FullPlanContent";
import PlanMarkdownGlobalStyles from "./PlanMarkdownGlobalStyles";

import type { CombinedPlan, PlanTimerState, PlanViewMode } from "./types";

interface PlanPreachingViewProps {
  sermon: Sermon;
  combinedPlan: CombinedPlan;
  t: (key: string, options?: Record<string, unknown>) => string;
  timerState: PlanTimerState | null;
  isPlanPreaching: boolean;
  planViewMode: PlanViewMode | null;
  /** Show the sermon's thoughts under their points instead of the plan's text. */
  byThoughts?: boolean;
  noContentText: string;
  preachingDuration: number | null;
  onTimerStateChange: (timerState: PlanTimerState) => void;
  onTimerFinished: () => void;
  onSetDuration: (durationSeconds: number) => void;
}

export default function PlanPreachingView({
  sermon,
  combinedPlan,
  t,
  timerState,
  isPlanPreaching,
  planViewMode,
  byThoughts = false,
  noContentText,
  preachingDuration,
  onTimerStateChange,
  onTimerFinished,
  onSetDuration,
}: PlanPreachingViewProps) {
  // The timer bar stays in sight over the verse window.
  const timerBarRef = React.useRef<HTMLDivElement | null>(null);
  // Laid out once per sermon, not on every tick of the timer that redraws this view.
  const thoughts = React.useMemo(() => (byThoughts ? thoughtsForPreaching(sermon) : null), [byThoughts, sermon]);
  return (
    <>
      <PlanMarkdownGlobalStyles variant="preaching" />
      <div className={`${FULL_BLEED} break-words min-h-screen flex flex-col bg-gray-50 dark:bg-gray-900`}>
        <div ref={timerBarRef} className={`page-gesture-follow fixed top-0 left-0 right-0 z-40 border-b border-gray-200 dark:border-gray-700 shadow-sm ${TOP_BAR_SURFACE}`}>
          <PreachingTimer
            initialDuration={preachingDuration !== null ? preachingDuration : 0}
            className="border-0 shadow-none"
            onTimerStateChange={onTimerStateChange}
            onTimerFinished={onTimerFinished}
            onSetDuration={onSetDuration}
            sermonId={sermon?.id}
            exitFallbackPath={sermon?.id ? `/sermons/${sermon.id}` : undefined}
          />
        </div>

        <FloatingTextScaleControls />

        {planViewMode === "preaching" && (
          <main className="flex-1 overflow-y-auto pt-[72px]">
            <div className="preaching-content px-4 sm:px-6 pt-0 pb-8">
              <div className="mb-4 mt-0 lg:-mt-1">
                <Breadcrumbs forceShow={true} />
              </div>
              <FullPlanContent
                ownerId={sermon.userId}
              sermonWrittenIn={sermonLanguage(sermon)}
                sermonTitle={sermon.title}
                sermonVerse={sermon.verse}
                combinedPlan={combinedPlan}
                thoughts={thoughts}
                t={t}
                timerState={timerState}
                isPreachingMode={isPlanPreaching}
                noContentText={noContentText}
                keepVisibleTop={timerBarRef}
              />
            </div>
          </main>
        )}
      </div>
    </>
  );
}

