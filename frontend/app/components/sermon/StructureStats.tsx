"use client";

import Link from "next/link";
import React from "react";

import "@locales/i18n";

import { planEditorRoute } from '@/utils/sermonPlanAccess';
import { SERMON_SECTION_COLORS } from "@/utils/themeColors";
import { getFocusModeButtonColors } from "@/utils/themeColors";
import { getFocusModeUrl } from "@/utils/urlUtils";
import { useTranslation } from "@locales/useTranslation";

import type { Sermon } from "@/models/models";

interface StructureStatsProps {
  sermon: Sermon;
  tagCounts: {
    [key: string]: number;
  };
  totalThoughts: number;
  hasInconsistentThoughts?: boolean;
}

const StructureStats: React.FC<StructureStatsProps> = ({
  sermon,
  tagCounts,
  totalThoughts,
  hasInconsistentThoughts = false,
}) => {
  const { t } = useTranslation();

  // Use direct translation calls to avoid duplicate string warnings
  const structureEntriesTranslationKey = 'structure.entries';
  const structureRecommendedTranslationKey = 'structure.recommended';
  const structureFocusModeTranslationKey = 'structure.focusMode';

  const intro = tagCounts["intro"] || 0;
  const main = tagCounts["main"] || 0;
  const conclusion = tagCounts["conclusion"] || 0;

  const introPercentage = totalThoughts
    ? Math.round((intro / totalThoughts) * 100)
    : 0;
  const mainPercentage = totalThoughts
    ? Math.round((main / totalThoughts) * 100)
    : 0;
  const conclusionPercentage = totalThoughts
    ? Math.round((conclusion / totalThoughts) * 100)
    : 0;

  // Default colors
  const introColor = SERMON_SECTION_COLORS.introduction.base;
  const mainColor = SERMON_SECTION_COLORS.mainPart.base;
  const conclusionColor = SERMON_SECTION_COLORS.conclusion.base;

  return (
    <div className="p-4 sm:p-6 bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700">
      <div className="space-y-3 sm:space-y-4">
        <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden relative">
          <div className="absolute inset-0 flex">
            <div
              className="transition-all duration-500"
              style={{
                width: totalThoughts ? `${introPercentage}%` : "0%",
                backgroundColor: introColor,
              }}
              data-tooltip={`${t('tags.introduction')}: ${intro} ${t(structureEntriesTranslationKey, { count: intro })}`}
            />
            <div
              className="transition-all duration-500"
              style={{
                width: totalThoughts ? `${mainPercentage}%` : "0%",
                backgroundColor: mainColor,
              }}
              data-tooltip={`${t('tags.mainPart')}: ${main} ${t(structureEntriesTranslationKey, { count: main })}`}
            />
            <div
              className="transition-all duration-500"
              style={{
                width: totalThoughts ? `${conclusionPercentage}%` : "0%",
                backgroundColor: conclusionColor,
              }}
              data-tooltip={`${t('tags.conclusion')}: ${conclusion} ${t(structureEntriesTranslationKey, { count: conclusion })}`}
            />
          </div>
        </div>
        <div className="flex flex-row text-xs sm:text-sm min-h-[120px] overflow-hidden" style={{ display: 'flex', flexDirection: 'row' }}>
          <div className="flex-1 flex flex-col items-center text-center px-2 min-w-0" style={{ color: introColor, flex: '1 1 0%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div className="text-base sm:text-lg font-bold mb-1">{introPercentage}%</div>
            <span className="text-xs text-gray-500 dark:text-gray-400 mb-3 leading-tight">
              &ldquo;{t('tags.introduction')}&rdquo; <br />
              {t(structureRecommendedTranslationKey, { percent: 20 })}
            </span>
            <div className="mt-auto">
              <Link
                href={getFocusModeUrl('introduction', sermon.id)}
                className={`inline-flex items-center justify-center h-8 px-3 ${getFocusModeButtonColors('introduction').bg} ${getFocusModeButtonColors('introduction').hover} ${getFocusModeButtonColors('introduction').text} rounded text-xs transition-colors`}
              >
                {t(structureFocusModeTranslationKey)}
              </Link>
            </div>
          </div>
          <div className="flex-shrink-0 self-stretch w-px bg-gray-200 dark:bg-gray-700 mx-1 sm:mx-2" style={{ flexShrink: 0, alignSelf: 'stretch' }} />
          <div className="flex-1 flex flex-col items-center text-center px-2 min-w-0" style={{ color: mainColor, flex: '1 1 0%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div className="text-base sm:text-lg font-bold mb-1">{mainPercentage}%</div>
            <span className="text-xs text-gray-500 dark:text-gray-400 mb-3 leading-tight">
              &ldquo;{t('tags.mainPart')}&rdquo;
              <br />
              {t(structureRecommendedTranslationKey, { percent: 60 })}
            </span>
            <div className="mt-auto">
              <Link
                href={getFocusModeUrl('main', sermon.id)}
                className={`inline-flex items-center justify-center h-8 px-3 ${getFocusModeButtonColors('mainPart').bg} ${getFocusModeButtonColors('mainPart').hover} ${getFocusModeButtonColors('mainPart').text} rounded text-xs transition-colors`}
              >
                {t(structureFocusModeTranslationKey)}
              </Link>
            </div>
          </div>
          <div className="flex-shrink-0 self-stretch w-px bg-gray-200 dark:bg-gray-700 mx-1 sm:mx-2" style={{ flexShrink: 0, alignSelf: 'stretch' }} />
          <div className="flex-1 flex flex-col items-center text-center px-2 min-w-0" style={{ color: conclusionColor, flex: '1 1 0%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div className="text-base sm:text-lg font-bold mb-1">{conclusionPercentage}%</div>
            <span className="text-xs text-gray-500 dark:text-gray-400 mb-3 leading-tight">
              &ldquo;{t('tags.conclusion')}&rdquo; <br />
              {t(structureRecommendedTranslationKey, { percent: 20 })}
            </span>
            <div className="mt-auto">
              <Link
                href={getFocusModeUrl('conclusion', sermon.id)}
                className={`inline-flex items-center justify-center h-8 px-3 ${getFocusModeButtonColors('conclusion').bg} ${getFocusModeButtonColors('conclusion').hover} ${getFocusModeButtonColors('conclusion').text} rounded text-xs transition-colors`}
              >
                {t(structureFocusModeTranslationKey)}
              </Link>
            </div>
          </div>
        </div>
      </div>
      <div className="mt-4 sm:mt-6 space-y-2">
        <StructurePlanToggle
          sermon={sermon}
          sermonId={sermon.id}
          hasInconsistentThoughts={hasInconsistentThoughts}
          t={t}
        />
      </div>
    </div>
  );
};

const TOGGLE_PART = 'relative z-10 flex flex-1 items-center justify-center px-4 py-2 text-center text-sm font-medium transition-all duration-200 ease-in-out';
const TOGGLE_LIVE = 'text-white hover:scale-105 hover:shadow-lg active:scale-95';

// New component for structure/plan toggle
const StructurePlanToggle: React.FC<{
  /** The plan button must open the editor this plan is kept in, not always the paired one. */
  sermon: Sermon;
  sermonId: string;
  hasInconsistentThoughts: boolean;
  t: (key: string, options?: Record<string, unknown>) => string;
}> = ({ sermon, sermonId, hasInconsistentThoughts, t }) => {
  return (
    <div className="relative inline-flex items-center rounded-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 overflow-hidden w-full shadow-sm hover:shadow-md transition-shadow duration-200">
      {/* Gradient background that spans both buttons */}
      <span
        className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-600 transition-all duration-300 ease-in-out"
        style={{
          width: '100%',
          opacity: hasInconsistentThoughts ? 0.3 : 1,
        }}
      />

      {/* Links, fetched ahead: through the router a press stood without an answer until the server's came (0.4 s on production). */}
      {hasInconsistentThoughts ? (
        <button type="button" disabled className={`${TOGGLE_PART} rounded-l-full text-gray-400 cursor-not-allowed`} title={t('structure.inconsistentTagsWarning')}>
          {t('structure.workButton')}
        </button>
      ) : (
        <Link href={`/sermons/${sermonId}/structure`} prefetch className={`${TOGGLE_PART} rounded-l-full ${TOGGLE_LIVE}`}>
          {t('structure.workButton')}
        </Link>
      )}

      {/* White separator line */}
      <div className="relative z-20 w-0.5 h-6 bg-white/90 dark:bg-white/70 mx-1 rounded-full shadow-sm" />

      <Link href={planEditorRoute(sermonId, sermon)} prefetch className={`${TOGGLE_PART} rounded-r-full ${TOGGLE_LIVE}`}>
        {t('plan.pageTitle')}
      </Link>
    </div>
  );
};

export default StructureStats;
