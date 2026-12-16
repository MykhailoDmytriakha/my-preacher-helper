"use client";

import Link from "next/link";
import React, { useMemo, useRef, useState } from "react";

import ScriptureOpening from "@/components/common/ScriptureOpening";
import ExportButtons from "@/components/ExportButtons";
import ViewPlanMenu from "@/components/plan/ViewPlanMenu";
import SourceNoteChips from "@/components/sermon/SourceNoteChips";
import { useOpenInBible } from "@/hooks/useOpenInBible";
import { verseReferences } from "@/utils/bibleLink";
import { sermonLanguage } from "@/utils/documentLanguage";
import { getExportContent as exportSermonContent } from "@/utils/exportContent";
import { normalizePlanArrows } from "@/utils/markdownUtils";
import { planMarkdownToPlainText } from "@/utils/planHierarchy";
import { renderPlanWithFallback, type PlanTextMap } from "@/utils/planText";
import { getSermonPlanData } from "@/utils/sermonPlanAccess";
import { preachableThoughts } from "@/utils/thoughtsForPreaching";

import { PlanModeSwitch } from "./PlanModeSwitch";

import type { CombinedPlan } from "./types";
import type { Sermon } from "@/models/models";

/**
 * THE TOOLS ABOVE THE PLAN — one header, whichever editor is open.
 *
 * Going back, reading the plan whole, walking out to preach, exporting, switching editor:
 * every one of these belongs to the DOCUMENT, not to the mode it is being typed in. They
 * were built twice, once per route, and drifted — the mode switch ended up 1221px apart
 * horizontally and every document button 157px apart vertically, so switching editor moved
 * the button out from under the preacher's finger.
 *
 * So the header is a COMPONENT, not a convention: both routes mount it in one line and
 * neither can lay it out its own way. What genuinely differs is passed in, and there are
 * exactly three such things — which line names the mode, what to do when the person walks
 * away with unsaved text, and how this screen builds its export.
 *
 * Everything specific to a mode goes BELOW this block, in the route's own file. That is the
 * rule that keeps this from growing flags: if it is not on all three screens, it is not here.
 */

/** Which line names the mode. Kept here so the three screens cannot disagree about it. */
const SUBTITLE_KEY: Record<PlanEditorMode, string> = {
  ai: "plan.fromThoughtsSubtitle",
  manual: "plan.manualSubtitle",
  note: "plan.fromNote.subtitle",
};

export type PlanEditorMode = "manual" | "ai" | "note";

/**
 * How a screen builds what export and copying hand over. The paired screen's own builder
 * answers `type: "thoughts"` as well, which is why this is a type and not a fixed function.
 */
export type PlanExportContentBuilder = (
  format: "plain" | "markdown",
  options?: { includeTags?: boolean; type?: "thoughts" | "plan" }
) => Promise<string>;

/** The conspectus as one markdown document — the default an editor gets if it brings nothing. */
export function planAsMarkdown(
  sermon: Sermon,
  combinedPlan: CombinedPlan,
  t: (key: string, options?: Record<string, unknown>) => string,
  noContentText: string
): string {
  const title = `# ${sermon.title}\n\n`;
  const verse = sermon.verse ? `> ${sermon.verse}\n\n` : "";
  const section = (key: keyof CombinedPlan) =>
    `## ${t(`sections.${key}`)}\n\n${combinedPlan[key] || noContentText}\n\n`;

  return normalizePlanArrows(
    `${title}${verse}${section("introduction")}${section("main")}${section("conclusion")}`
  );
}

export interface PlanPageHeaderProps {
  sermon: Sermon;
  sermonId: string;
  /** Which editor is rendering this — decides the subtitle and the pressed switch. */
  mode: PlanEditorMode;
  combinedPlan: CombinedPlan;
  shownPlanText?: PlanTextMap;
  t: (key: string, options?: Record<string, unknown>) => string;
  /** Guard for leaving with unsaved cells — the hand-written editor has some, the paired one does not. */
  onLeave?: React.MouseEventHandler<HTMLAnchorElement>;
  onSwitched?: (mode: PlanEditorMode) => void;
  beforeSwitch?: () => Promise<boolean>;
  onRequestPlanOverlay: (opener?: HTMLElement) => void;
  onRequestPreachingMode: () => void;
  onStartPreachingMode: () => void;
  /** Preaching from the sermon's thoughts; offered while any of them stands in a part of the sermon. */
  onPreachByThoughts: () => void;
  /**
   * The paired screen's builder does MORE than assemble the plan: asked for `type:
   * "thoughts"` it exports the thoughts instead. Sharing the header must not quietly take
   * that away, so a screen may bring its own builder and the default only assembles the plan.
   */
  getExportContent?: PlanExportContentBuilder;
  getPdfContent?: () => Promise<React.ReactNode>;
  /** A copy for reading: switching the editor would store a mode the copy cannot keep. */
  readOnly?: boolean;
  modeHistory?: React.ReactNode;
}

export default function PlanPageHeader({
  sermon,
  sermonId,
  mode,
  combinedPlan,
  shownPlanText,
  t,
  onLeave,
  onSwitched,
  beforeSwitch,
  onRequestPlanOverlay,
  onRequestPreachingMode,
  onStartPreachingMode,
  onPreachByThoughts,
  getExportContent,
  getPdfContent,
  readOnly = false,
  modeHistory,
}: PlanPageHeaderProps) {
  const sectionMenuRef = useRef<HTMLDivElement>(null);
  // Leaving for the Bible saves the cells being edited first, as switching editors does.
  const { here, locale, openHref: openInBible } = useOpenInBible(beforeSwitch, `/sermons/${sermonId}/plan`);
  const [showSectionMenu, setShowSectionMenu] = useState(false);

  const thoughts = useMemo(() => preachableThoughts(sermon), [sermon]);

  const noContentText = t("plan.noContent");

  const buildExportContent: PlanExportContentBuilder =
    getExportContent ??
    (async (format, options) => {
      // «Thoughts» exports the thoughts; the plan is what this page shows, unsaved edits included
      // (BUG-20261122-export-txt-plan-choice-lost: the choice was ignored and «Thoughts» gave the plan).
      if (options?.type === "thoughts") {
        return exportSermonContent(sermon, undefined, { format, includeTags: options.includeTags, type: "thoughts" });
      }
      const exportPlan = format === "markdown" && shownPlanText
        ? renderPlanWithFallback(sermon, shownPlanText) : combinedPlan;
      const markdown = planAsMarkdown(sermon, exportPlan, t, noContentText);
      if (format === "markdown") return markdown;

      return planMarkdownToPlainText(markdown);
    });

  return (
    <div className="space-y-4" data-testid="plan-page-header">
      <Link
        href={`/sermons/${sermonId}`}
        onClick={onLeave}
        data-testid="plan-header-back"
        className="inline-flex items-center gap-1 text-blue-600 hover:underline dark:text-blue-400"
      >
        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
          <path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" />
        </svg>
        {t("actions.backToSermon")}
      </Link>

      <div className="space-y-2">
        <h1
          data-testid="plan-header-title"
          className="[overflow-wrap:anywhere] text-2xl font-bold text-gray-900 dark:text-white lg:text-3xl"
        >
          {sermon.title}
        </h1>

        {/* Where this plan's material came FROM — the same chip the sermon header carries, in
            the same place under the title. Provenance belongs to the DOCUMENT, not to the editor
            it is open in, so it shows in all three modes. It opens in a new tab here, unlike on
            the sermon: this screen holds unsaved cells.
            The row exists only when the sermon NAMES a note — a wrapper that is always there
            costs a gap under the title of every other sermon — and it reserves the chip's height
            while the note titles are still being read, so nothing under it jumps once they
            arrive. Both facts come from the sermon itself, before any fetch answers. */}
        {!!sermon.sourceNoteIds?.length && (
          <div
            data-testid="plan-header-source"
            className="flex min-h-[26px] flex-wrap items-center gap-2"
          >
            <SourceNoteChips sermon={sermon} openInNewTab />
          </div>
        )}

        {sermon.verse && (
          <div
            data-testid="plan-header-verse"
            className="border-l-4 border-blue-500 pl-4 dark:border-blue-400"
          >
            {/* The passage the verse opens with opens the way the page opens references (over it); with none around, the Bible, "← Plan" back. */}
            <p className="whitespace-pre-line text-lg italic text-gray-700 dark:text-gray-300">
              <ScriptureOpening
                text={sermon.verse}
                places={verseReferences(sermon.verse, { locale, from: here, written: sermonLanguage(sermon) })}
                onOpen={(href) => openInBible(href)}
              />
            </p>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("common.scripture")}</p>
          </div>
        )}

        <p
          data-testid="plan-header-subtitle"
          className="text-gray-500 dark:text-gray-400"
        >
          {t(SUBTITLE_KEY[mode])}
        </p>
      </div>

      {!readOnly && <div data-testid="plan-header-mode-switch">
        <PlanModeSwitch
          sermon={sermon}
          current={mode}
          beforeSwitch={beforeSwitch}
          onSwitched={onSwitched}
        />
        {modeHistory}
      </div>}

      <div className="flex flex-wrap items-center gap-3">
        <ViewPlanMenu
          combinedPlan={combinedPlan}
          sectionMenuRef={sectionMenuRef}
          showSectionMenu={showSectionMenu}
          setShowSectionMenu={setShowSectionMenu}
          onRequestPlanOverlay={onRequestPlanOverlay}
          onRequestPreachingMode={onRequestPreachingMode}
          onStartPreachingMode={onStartPreachingMode}
          onPreachByThoughts={thoughts.shown > 0 ? onPreachByThoughts : undefined}
          thoughtsLeftOut={thoughts.leftOut}
        />

        <ExportButtons
          sermonId={sermonId}
          getExportContent={buildExportContent}
          getPdfContent={getPdfContent}
          title={sermon.title || t('dashboardHome.sections.sermons.untitled')}
          className="w-full sm:ml-auto sm:w-auto"
          disabledFormats={["pdf"]}
          planData={getSermonPlanData(sermon, { plan: combinedPlan, text: shownPlanText })}
          sermonTitle={sermon.title}
        />
      </div>
    </div>
  );
}
