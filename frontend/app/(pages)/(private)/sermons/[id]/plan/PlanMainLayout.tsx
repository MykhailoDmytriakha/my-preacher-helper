import { Key, Lightbulb, List, Save } from "lucide-react";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import { SwitchViewIcon } from "@/components/Icons";
import KeyFragmentsModal from "@/components/plan/KeyFragmentsModal";
import { PlanComparison, PlanComparisonLegend } from "@/components/plan/PlanComparison";
import PlanGenerateControl from "@/components/plan/PlanGenerateControl";
import PlanMarkdown from "@/components/plan/PlanMarkdown";
import { PlanPartColors } from "@/components/plan/PlanPartNames";
import PlanVolumeSelector from "@/components/plan/PlanVolumeSelector";
import { ProgressSidebar } from "@/components/plan/ProgressSidebar";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import hoverActions from "@/components/ui/HoverActions.module.css";
import { Plan, Sermon, SermonPoint, Thought } from "@/models/models";
import { markdownPreviewText } from '@/utils/markdownPlainText';
import { BOARD_EDGE, INNER_FRAME_SIDE, LEVEL_INDENT, OUTER_FRAME_SIDE, WORDS_IN_OUTER_FRAME } from '@/utils/phoneWidth';
import { editsBehind, editsOfPoint } from "@/utils/planEdits";
import { formatLegacyPlanHeadings } from "@/utils/planHierarchy";
import { legacyPlanCellFormatter, legacySectionText, readPlanText } from "@/utils/planText";
import { buildSubPointRenderableEntries } from "@/utils/subPoints";
import { NEUTRAL_CAPTION, SERMON_SECTION_COLORS } from "@/utils/themeColors";
import MarkdownDisplay from "@components/MarkdownDisplay";
import { useTranslation } from "@locales/useTranslation";

import {
  MARKDOWN_SECTION_VARIANT_CLASSES,
  SECTION_NAMES,
  SECTION_TONE_CLASSES,
  TRANSLATION_KEYS,
} from "./constants";
import { EditableTitle } from "./EditableTitle";
import { PlanCellEditor } from "./PlanCellEditor";
import { PlanCellEditToggle } from "./PlanCellEditToggle";
import PlanEditsWindow from "./PlanEditsWindow";
import PlanMarkdownGlobalStyles from "./PlanMarkdownGlobalStyles";
import PlanMissingParts from "./PlanMissingParts";
import { planNodesForPoint, pointHasContent } from "./planNodes";
import { PlanPointRequest, PlanVersionCell, PlanVersionNotes, PlanVersionTurn, versionSaveLabel } from "./PlanPointVersions";
import { roundOnScreen, showsCells } from "./usePlanEdits";
import { PLAN_SAVE_CARD, usePlanSaveKey, withSaveKey } from "./usePlanSaveKey";

import type { PlanPointResult } from "./planPointResult.client";
import type {
  RegisterPairedCardRef,
  SectionColors,
  SermonSectionKey,
} from "./types";
import type { PlanEditPlace } from "./usePlanEdits";
import type { PlanVersionActions, ShownVersions } from "./usePlanPointVersions";
import type { PlanEdit } from "@/utils/planEdits";
import type { WriteSubmission } from '@/utils/recoverableWrite';

const Card = React.forwardRef<HTMLDivElement, { className?: string; children: React.ReactNode }>(
  ({ className, children }, ref) => (
    <div
      ref={ref}
      className={`bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-sm ${className || ""}`}
    >
      {children}
    </div>
  )
);
Card.displayName = "Card";


const SectionHeader = ({ section, onSwitchPage, readOnly }: { section: SermonSectionKey; onSwitchPage?: () => void; readOnly: boolean }) => {
  const { t } = useTranslation();
  const themeSection = section === "main" ? "mainPart" : section;
  const colors = SERMON_SECTION_COLORS[themeSection as "introduction" | "mainPart" | "conclusion"];
  const sectionToneClasses = SECTION_TONE_CLASSES[section];

  return (
    <div className={`lg:col-span-2 rounded-lg overflow-hidden border ${sectionToneClasses.surface}`}>
      <div
        className={`py-3 pl-2 pr-3 border-b border-l-4 ${sectionToneClasses.border} flex flex-wrap items-center gap-x-4 gap-y-2`}
        style={{ borderLeftColor: colors.light }}
      >
        <h2 className={`min-w-0 flex-1 text-xl font-semibold ${sectionToneClasses.text}`}>
          {t(`sections.${section}`)}
        </h2>
        {!readOnly && <PlanVolumeSelector part={section} className="order-last w-full sm:order-none sm:w-auto" />}
        {onSwitchPage && (
          <button
            onClick={onSwitchPage}
            className="group p-1 bg-white/20 rounded-full border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 dark:focus-visible:ring-blue-300"
            title={t("plan.switchToStructure", { defaultValue: "Switch to Structure view" })}
            aria-label={t("plan.switchToStructure", { defaultValue: "Switch to Structure view" })}
          >
            <SwitchViewIcon className={`h-4 w-4 ${sectionToneClasses.text} group-hover:text-gray-900 dark:group-hover:text-gray-100`} />
          </button>
        )}
      </div>
      <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-4 px-3 pb-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white/90 text-gray-800 dark:bg-gray-800 dark:text-gray-100 text-xs font-semibold shadow-sm">
            <Lightbulb className="h-4 w-4" />
            {t("plan.columns.thoughts")}
          </span>
        </div>
        <div className="flex items-center justify-start gap-2">
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white/90 text-gray-800 dark:bg-gray-800 dark:text-gray-100 text-xs font-semibold shadow-sm">
            <List className="h-4 w-4" />
            {t("plan.columns.plan")}
          </span>
        </div>
      </div>
    </div>
  );
};

const MarkdownRenderer = ({ markdown, section }: { markdown: string; section?: SermonSectionKey }) => {
  const sectionVariantClass = section ? MARKDOWN_SECTION_VARIANT_CLASSES[section] : "";

  return (
    <PlanMarkdown markdown={markdown} className={`prose prose-sm md:prose-base dark:prose-invert max-w-none prose-scaled ${sectionVariantClass}`} />
  );
};

/** What stands beside the plan's own text in every point: `planVersions.ts` says which text stands where on the line of time. */
export type PlanPointTexts = {
  versions: Readonly<Record<string, ShownVersions>>;
  actions: PlanVersionActions;
  requests: Readonly<Record<string, Exclude<PlanPointResult, { kind: 'ready' }>>>;
  /** Points whose answer the screen waits for after a reload: the button spins, the cells stay open — it will be offered. */
  waiting: Readonly<Record<string, boolean>>;
  checkRequest: (pointId: string, resume?: boolean) => Promise<void>;
  dismissRequest: (pointId: string) => void;
  /** Measures the pair of cards of the point anew, shorter ones too. */
  refit: (pointId: string) => void;
};
/** Rewriting a point's name in its card: the name is the structure's (`useOutlineWrite`). Held while a question about the structure waits. */
export type PlanPointNames = {
  held: boolean;
  renamePoint: (pointId: string, title: string) => void;
  renameSubPoint: (pointId: string, subPointId: string, title: string) => void;
};

/** The rounds of his edits (`usePlanEdits`) and the window where he says them. */
export type PlanPointEdits = {
  openId: string | null;
  open: (pointId: string) => void;
  close: () => void;
  all: readonly PlanEdit[];
  /** `taken` is told when the request, his words in it, is kept on the device. False when no answer came. */
  send: (pointId: string, shown: Record<string, string>, said: string, taken: () => void) => Promise<boolean>;
  /** The rounds are read: a new one knows what was said before it. */
  ready: boolean;
  goTo: (pointId: string, place: PlanEditPlace) => void;
  /** The round whose plan he went back to, by point. */
  chosen: Readonly<Record<string, string | undefined>>;
  /** Words of requests that did not work out, by point. */
  unsent: Readonly<Record<string, string>>;
  unsentTaken: (pointId: string) => void;
};
const NO_TEXTS: PlanPointTexts = {
  versions: {}, requests: {}, waiting: {},
  actions: { turn: () => undefined, compare: () => undefined, goToSource: () => undefined, decide: async () => undefined, write: async () => undefined },
  checkRequest: async () => undefined, dismissRequest: () => undefined, refit: () => undefined,
};

interface PlanMainLayoutContextValue {
  sermon: Sermon;
  formatCell: (nodeId: string, markdown: string) => string;
  /**
   * HAND-WRITTEN CONSPECTUS — the whole screen, not a per-point decision.
   *
   * When a sermon has no thoughts at all there is nothing to show beside the text, and
   * every AI affordance on this screen is dead weight: generation has no fuel, key
   * fragments belong to thoughts, and plan length only steers generation. So the screen
   * becomes one column of writing cells and drops all three.
   *
   * Deciding this per point instead made the layout jump between one and two columns
   * down the page. Deciding it once, for the sermon, keeps the rhythm even.
   */
  isLoading: boolean;
  generatingIds: Record<string, boolean>;
  texts: PlanPointTexts;
  edits?: PlanPointEdits;
  names?: PlanPointNames;
  aiBlocked: boolean;
  registerPairRef: RegisterPairedCardRef;
  generatedContent: Record<string, string>;
  sermonId: string;
  noContentText: string;
  t: (key: string, options?: Record<string, unknown>) => string;
  userActionValues: Record<string, string>;
  foreignValuesBeforeAction: Record<string, { value: string }>;
  modifiedContent: Record<string, boolean>;
  savedSermonPoints: Record<string, boolean>;
  editModePoints: Record<string, boolean>;
  getThoughtsForSermonPoint: (outlinePointId: string) => Thought[];
  onGenerate: (outlinePointId: string) => Promise<unknown>;
  onOpenFragmentsModal: (outlinePointId: string) => void;
  /**
   * Saves EVERY cell of one outline point at once — see `planNodes.ts`. The map is keyed
   * by node id (the point's own id and each sub-point's id), because a preacher filling a
   * skeleton edits several cells before pressing save, and sending only the point's own
   * text would silently drop the rest.
   */
  onSaveSermonPoint: (outlinePointId: string, contentByNodeId: Record<string, string>, section: keyof Plan) => Promise<boolean>;
  /** One cell (the point's own text or a sub-point's) between reading and writing. */
  onToggleEditMode: (nodeId: string, outlinePointId: string) => void;
  onSyncPairHeights: (section: SermonSectionKey, pointId: string) => void;
  onUpdateCombinedPlan: (outlinePointId: string, content: string, section: SermonSectionKey) => void;
  onAuthorCell?: (nodeId: string) => void;
  setGeneratedContent: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setModifiedContent: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onSwitchToStructure: () => void;
  /** A copy for reading: every card shows its text and offers no editor, save or generation. */
  readOnly: boolean;
}

const PlanMainLayoutContext = createContext<PlanMainLayoutContextValue | null>(null);

function usePlanMainLayoutContext() {
  return useContext(PlanMainLayoutContext) as PlanMainLayoutContextValue;
}

interface SermonPointCardProps {
  outlinePoint: SermonPoint;
  thoughts: Thought[];
  sectionName: SermonSectionKey;
}

/** The thoughts of a point, each under its sub-point: beside the plan, and in the window of edits. */
const PointThoughts = ({ outlinePoint, thoughts, sectionColors }: { outlinePoint: SermonPoint; thoughts: Thought[]; sectionColors: SectionColors }) => {
  const { t } = usePlanMainLayoutContext();
  const renderEntries = buildSubPointRenderableEntries(thoughts, outlinePoint.subPoints ?? []);
  const hasSubPoints = (outlinePoint.subPoints?.length ?? 0) > 0;

  const renderThought = (thought: Thought) => (
    <div key={thought.id} className="mb-3 text-gray-700 dark:text-gray-300 leading-relaxed text-base flex items-start gap-2">
      <span className="mt-1.5">•</span>
      <div className="flex-1 min-w-0">
        <MarkdownDisplay content={thought.text} compact />
        {thought.keyFragments && thought.keyFragments.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {thought.keyFragments.map((fragment, index) => (
              <Chip
                key={index}
                tone="custom"
                size="sm"
                style={{ backgroundColor: sectionColors.light, color: sectionColors.dark }}
              >
                &quot;{markdownPreviewText(fragment)}&quot;
              </Chip>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {renderEntries.map((entry) => (
        entry.type === "item" ? (
          <div key={entry.item.id} className="mt-2 ml-4 text-base">
            {renderThought(entry.item)}
          </div>
        ) : (
          <div key={entry.subPoint.id} className={`mt-3 ${LEVEL_INDENT} border-l-2 border-gray-200 dark:border-gray-600`}>
            <h4 className="text-base font-semibold text-gray-600 dark:text-gray-300 mb-1">{entry.subPoint.text}</h4>
            {entry.items.length > 0 ? (
              <div className="ml-2 text-base">
                {entry.items.map(renderThought)}
              </div>
            ) : (
              <p className={`text-xs ${NEUTRAL_CAPTION} ml-2`}>{t("plan.noThoughts")}</p>
            )}
          </div>
        )
      ))}
      {thoughts.length === 0 && !hasSubPoints && (
        <p className="text-base text-gray-500 ml-4">{t("plan.noThoughts")}</p>
      )}
    </>
  );
};

const SermonPointCard = React.forwardRef<HTMLDivElement, SermonPointCardProps>(({
  outlinePoint,
  thoughts,
  sectionName,
}, ref) => {
  const { t } = useTranslation();
  const {
    onGenerate,
    generatedContent,
    generatingIds,
    texts,
    edits,
    aiBlocked,
    onOpenFragmentsModal,
    readOnly,
  } = usePlanMainLayoutContext();

  const themeSectionName = sectionName === "main" ? "mainPart" : sectionName;
  const sectionColors = SERMON_SECTION_COLORS[themeSectionName as "introduction" | "mainPart" | "conclusion"];
  const sectionToneClasses = SECTION_TONE_CLASSES[sectionName];
  const keyFragmentsCount = thoughts.reduce((count, thought) => count + (thought.keyFragments?.length || 0), 0);
  // The answer fills the point and its sub-points, so text in any cell of the card makes the button "Regenerate".
  const currentGeneratedContent = pointHasContent(outlinePoint, generatedContent);
  const isGenerating = Boolean(generatingIds[outlinePoint.id]) || Boolean(texts.waiting[outlinePoint.id]);
  // A request with no answer yet is not asked twice; an answer that waits or a failure is replaced by the new one.
  const isAsked = texts.requests[outlinePoint.id]?.kind === "pending";

  return (
    <Card
      ref={ref}
      className={`h-full py-4 ${INNER_FRAME_SIDE[4]} border bg-white dark:bg-gray-800 ${sectionToneClasses.border}`}
    >
      <h3 className={`font-semibold text-lg mb-2 ${sectionToneClasses.text} flex justify-between items-center`}>
        {outlinePoint.text}
        {!readOnly && <div className="flex gap-2">
          <Button
            onClick={() => onOpenFragmentsModal(outlinePoint.id)}
            variant="section"
            sectionColor={sectionColors}
            className="relative inline-flex h-8 w-8 items-center justify-center !p-0"
            title={t("plan.markKeyFragments")}
          >
            <Key className="h-4 w-4" />
            {keyFragmentsCount > 0 && (
              <span
                className="absolute -top-1 -right-1 text-xs bg-white dark:bg-gray-700 text-gray-900 dark:text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] font-bold border"
                style={{ borderColor: sectionColors.light }}
              >
                {keyFragmentsCount}
              </span>
            )}
          </Button>
          <PlanGenerateControl
            onEdit={edits && (currentGeneratedContent || edits.all.some(({ pointId }) => pointId === outlinePoint.id)) ? () => edits.open(outlinePoint.id) : undefined}
            onClick={() => void onGenerate(outlinePoint.id)}
            colors={sectionColors}
            generating={isGenerating}
            disabled={isGenerating || isAsked || aiBlocked}
            label={isGenerating ? t("plan.generating") : isAsked ? t("plan.pointResultLate")
              : aiBlocked ? t("settings.usage.aiUsageExhausted") : currentGeneratedContent ? t("plan.regenerate") : t("plan.generate")}
          />
        </div>}
      </h3>

      <div className="mb-3">
        <PointThoughts outlinePoint={outlinePoint} thoughts={thoughts} sectionColors={sectionColors} />
      </div>
    </Card>
  );
});
SermonPointCard.displayName = "SermonPointCard";

interface PlanOutlinePointEditorProps {
  outlinePoint: SermonPoint;
  sectionKey: SermonSectionKey;
  sectionColors: SectionColors;
  /** Saved text keyed by node id — read through `readPlanText`, not from a raw field. */
  savedTextByNodeId?: Record<string, string>;
  /** Position within its section — printed as "2." beside the title. */
  pointIndex?: number;
  /** All the points of the section: an introduction and a conclusion are measured by the law as one. */
  sectionPoints: SermonPoint[];
}

/**
 * The generated text of ONE outline point, beside the thoughts it was built from.
 *
 * Writing without thoughts lives on its own screen (`plan/manual`): it is a form over the
 * skeleton, with a cell per sub-point and no generation at all. Keeping both here meant
 * every change had to be reasoned about twice.
 */
const PlanOutlinePointEditor = React.forwardRef<HTMLDivElement, PlanOutlinePointEditorProps>(({
  outlinePoint,
  sectionKey,
  sectionColors,
  savedTextByNodeId,
  pointIndex = 0,
  sectionPoints,
}, ref) => {
  const {
    generatedContent,
    formatCell,
    userActionValues,
    foreignValuesBeforeAction,
    modifiedContent,
    savedSermonPoints,
    editModePoints,
    generatingIds,
    noContentText,
    t,
    onSaveSermonPoint,
    onToggleEditMode,
    onSyncPairHeights,
    onUpdateCombinedPlan,
    onAuthorCell,
    setGeneratedContent,
    setModifiedContent,
    texts,
    names,
    readOnly,
  } = usePlanMainLayoutContext();

  const sectionToneClasses = SECTION_TONE_CLASSES[sectionKey];
  const nodes = planNodesForPoint(outlinePoint, pointIndex);
  // Each cell opens for writing on its own, by the switch standing with its text.
  const cellEditing = (nodeId: string) => !readOnly && Boolean(editModePoints[nodeId]);
  // The keyboard follows the switch: it moves to the toolbar's end on opening, back to the corner on closing.
  const [switchedId, setSwitchedId] = useState<string | null>(null);
  const toggleCell = (nodeId: string) => {
    setSwitchedId(nodeId);
    onToggleEditMode(nodeId, outlinePoint.id);
  };
  const isEditMode = nodes.some(node => cellEditing(node.id));

  /**
   * THE CELLS OF THIS POINT — its own, then one per sub-point.
   *
   * This card used to hold exactly ONE cell, keyed by the point, while the document is
   * assembled from every node (`utils/planText.ts`). Text written under a sub-point therefore
   * appeared when preaching and NOWHERE on the screen where the plan is edited: the preacher
   * met his own plan looking half empty, with no way to reach the missing half.
   */
  const currentContent = generatedContent[outlinePoint.id] || "";
  const isModified = nodes.some((node) => Boolean(modifiedContent[node.id]));
  const isSaved = nodes.some((node) => Boolean(savedSermonPoints[node.id]));
  /** Everything this card holds — one save writes the point and its sub-points together. */
  const cellsOfThisPoint = Object.fromEntries(
    nodes.filter(node => isModified ? modifiedContent[node.id] : node.id === outlinePoint.id)
      .map((node) => [node.id, generatedContent[node.id] ?? ""])
  );

  /** Other texts of the point, and the one of them that is on the screen: undefined while there is nothing to decide. */
  const versions = readOnly ? undefined : texts.versions[outlinePoint.id];
  const looked = versions && versions.shown.kind !== "standing" ? versions : undefined;
  const firstCompared = nodes.find((node) => looked && node.id in looked.shown.cells)?.id;
  const request = readOnly ? undefined : texts.requests[outlinePoint.id];
  const isWaiting = Boolean(texts.waiting[outlinePoint.id]);
  const busy = nodes.some((node) => Boolean(generatingIds[node.id]));
  const settling = Boolean(versions?.settling);
  // The Save of a point with versions is lit until one of them is saved; while he writes it is the ordinary one.
  const choosing = Boolean(versions && !versions.writing);
  const isLit = isModified || choosing;
  const save = () => onSaveSermonPoint(outlinePoint.id, cellsOfThisPoint, sectionKey);
  const pressSave = () => void (versions ? texts.actions.decide(outlinePoint.id, save) : save());
  const writing = isEditMode && !looked;
  const card = useRef<HTMLHeadingElement>(null);
  usePlanSaveKey(writing, !settling && isModified ? pressSave : undefined, card);

  useEffect(() => {
    onSyncPairHeights(sectionKey, outlinePoint.id);
  }, [currentContent, isEditMode, onSyncPairHeights, outlinePoint.id, request?.kind, sectionKey]);
  // Another version, and a comparison more so, is another height: the pair is measured from nothing, not only raised.
  const { refit } = texts;
  const look = versions && JSON.stringify([versions.shown.id, versions.compared]);
  const measuredFor = useRef(look);
  useEffect(() => {
    if (measuredFor.current === look) return;
    measuredFor.current = look;
    refit(outlinePoint.id);
  }, [look, outlinePoint.id, refit]);

  return (
    <div
      ref={ref}
      {...PLAN_SAVE_CARD}
      className={`h-full bg-white dark:bg-gray-800 border rounded-lg py-4 ${INNER_FRAME_SIDE[4]} shadow-sm`}
    >
      <h3 ref={card} className={`font-semibold text-lg mb-2 ${sectionToneClasses.text} flex justify-between items-center gap-2 ${hoverActions.row}`}>
        <span className="flex min-w-0 flex-1 items-baseline gap-1">
          <span className="shrink-0 opacity-60">{pointIndex + 1}.</span>
          {!names ? <span className="min-w-0 px-1">{outlinePoint.text}</span> : <EditableTitle value={outlinePoint.text}
            ariaLabel={t("plan.renamePoint")} disabled={names.held} onRename={(next) => names.renamePoint(outlinePoint.id, next)} />}
        </span>
        {!readOnly && <div className="flex shrink-0 items-center gap-2">
          {versions && <PlanVersionTurn pointId={outlinePoint.id} versions={versions} actions={texts.actions} />}
          <Button
            className="inline-flex h-8 w-8 items-center justify-center !p-0"
            onClick={pressSave}
            variant={isLit ? "section" : "default"}
            sectionColor={isLit ? sectionColors : undefined}
            // Emptying the text is a legitimate edit — gating on "has content" left the
            // stored text impossible to remove.
            // A newer text on its way does not hold the choice between the ones that are here.
            disabled={settling || (!choosing && !isModified && isSaved)}
            title={withSaveKey(t(versions && choosing ? versionSaveLabel(versions) : "plan.save"), writing)}
            ariaLabel={t(versions && choosing ? versionSaveLabel(versions) : "plan.save")}
          >
            <Save className="h-4 w-4" />
          </Button>
        </div>}
      </h3>
      {versions && <PlanVersionNotes versions={versions} />}

      <div className="space-y-3">
        {nodes.map((node) => {
          const nodeContent = generatedContent[node.id] ?? "";
          const nodeSaved = savedTextByNodeId?.[node.id] ?? "";

          return (
            <div
              key={node.id}
              className={node.kind === "subPoint" ? `${LEVEL_INDENT} border-l-2 ${sectionToneClasses.border}` : ""}
            >
              {node.kind === "subPoint" && (
                <h4 className={`mb-1 flex items-baseline gap-1 text-base font-semibold ${sectionToneClasses.text} ${hoverActions.row}`}>
                  <span className="shrink-0 opacity-60">{node.label}</span>
                  {!names ? <span className="min-w-0 px-1">{node.heading}</span> : <EditableTitle value={node.heading}
                    ariaLabel={t("plan.renameSubPoint")} disabled={names.held} onRename={(next) => names.renameSubPoint(outlinePoint.id, node.id, next)} />}
                </h4>
              )}
              {cellEditing(node.id) && !looked ? (
                <PlanCellEditor
                  nodeId={node.id}
                  toolbarEnd={<PlanCellEditToggle editing takeFocus={switchedId === node.id} onToggle={() => toggleCell(node.id)} />}
                  value={nodeContent}
                  valueBeforeUserAction={foreignValuesBeforeAction[node.id]}
                  valueIsUserAction={userActionValues[node.id] !== undefined && userActionValues[node.id] === nodeContent}
                  placeholder={noContentText}
                  minHeight={node.kind === "subPoint" ? "90px" : "120px"}
                  onChange={(newContent) => {
                    onAuthorCell?.(node.id);
                    setGeneratedContent((prev) => ({ ...prev, [node.id]: newContent }));
                    setModifiedContent((prev) => ({ ...prev, [node.id]: newContent !== nodeSaved }));
                    onUpdateCombinedPlan(node.id, newContent, sectionKey);
                    onSyncPairHeights(sectionKey, outlinePoint.id);
                  }}
                />
              ) : (
                <div
                  data-testid="plan-point-preview-surface"
                  className="relative overflow-visible rounded-md border border-gray-200 bg-gray-50/70 text-base dark:border-gray-700/70 dark:bg-gray-900/20"
                >
                  <div className={`plan-cell-reading flow-root py-4 ${INNER_FRAME_SIDE[4]}`}>
                    {/* A comparison is for looking, and the text of the plan under his own words is to go back to: neither is written in. */}
                    {!readOnly && !settling && !looked?.compared && looked?.shown.kind !== "saved" && <PlanCellEditToggle editing={false} className="float-right -mr-2 -mt-2 ml-2"
                      takeFocus={switchedId === node.id} onToggle={() => looked ? void texts.actions.write(outlinePoint.id, node.id) : toggleCell(node.id)} />}
                    {looked ? <PlanVersionCell nodeId={node.id} versions={looked} format={formatCell} legend={node.id === firstCompared}>
                      {(markdown) => <MarkdownRenderer markdown={markdown.trim() ? markdown : noContentText} section={sectionKey} />}
                    </PlanVersionCell> : <MarkdownRenderer markdown={formatCell(node.id, nodeContent) || noContentText} section={sectionKey} />}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {request && <PlanPointRequest result={request} waiting={isWaiting} busy={busy}
        onCheck={() => void texts.checkRequest(outlinePoint.id)} onResume={() => void texts.checkRequest(outlinePoint.id, true)}
        onDismiss={() => texts.dismissRequest(outlinePoint.id)} />}
      {!readOnly && !looked && <PlanMissingParts section={sectionKey} points={sectionPoints} point={outlinePoint} contentByNodeId={generatedContent} t={t} />}
    </div>
  );
});
PlanOutlinePointEditor.displayName = "PlanOutlinePointEditor";

/** The window of edits over the point he has opened it for: the same thoughts, texts and Save as in its two cards. */
function PointEdits({ point, sectionKey, edits }: { point: SermonPoint; sectionKey: SermonSectionKey; edits: PlanPointEdits }) {
  const { sermonId, texts, generatedContent, generatingIds, aiBlocked, formatCell, noContentText, modifiedContent, getThoughtsForSermonPoint, onSaveSermonPoint, t } = usePlanMainLayoutContext();
  const nodes = planNodesForPoint(point);
  const versions = texts.versions[point.id];
  const shown = Object.fromEntries(nodes.map(({ id }) => [id, versions?.shown.cells[id] ?? generatedContent[id] ?? ""]));
  const own = editsOfPoint(edits.all, point.id);
  const { at, exact } = roundOnScreen(edits.all, point.id, shown, edits.chosen[point.id]);
  // What the round has changed stands in colour until he has seen enough of it.
  const [plain, setPlain] = useState<string | null>(null);
  const before = exact && at ? at.base ?? own.find(({ id }) => id === at.parent)?.cells : undefined;
  const changes = Boolean(before) && plain !== at?.id;
  const busy = Boolean(generatingIds[point.id]) || Boolean(texts.waiting[point.id]) || texts.requests[point.id]?.kind === "pending";
  const modified = nodes.filter(({ id }) => modifiedContent[id]);
  const choosing = Boolean(versions && !versions.writing);
  const save = () => onSaveSermonPoint(point.id, Object.fromEntries((modified.length ? modified : nodes).map(({ id }) => [id, generatedContent[id] ?? ""])), sectionKey);
  const colors = SERMON_SECTION_COLORS[sectionKey === "main" ? "mainPart" : sectionKey];
  const thoughts = getThoughtsForSermonPoint(point.id);
  /** With the tools of the plan where there is room, on a phone over the text: there too it can be read plain. */
  const toggleChanges = (place: string) => before && <button type="button" aria-pressed={changes} onClick={() => setPlain(changes && at ? at.id : null)}
          className={`${place} h-8 shrink-0 rounded-md px-2 text-[13px] font-semibold ring-1 ring-gray-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:ring-gray-600 ${changes ? "bg-gray-200 text-gray-900 dark:bg-gray-600 dark:text-white" : "text-gray-700 dark:text-gray-200"}`}>{t("plan.edits.changes")}</button>;
  const { unsentTaken } = edits;
  const takeUnsent = useCallback(() => unsentTaken(point.id), [point.id, unsentTaken]);
  return (
    <PlanEditsWindow sermonId={sermonId} pointId={point.id} pointName={point.text} edits={own}
      atId={exact ? at?.id : undefined} road={new Set(editsBehind(own, at?.id).map(({ id }) => id))} atStart={Boolean(own[0]?.base && showsCells(shown, own[0].base))}
      busy={busy} blocked={aiBlocked ? t("settings.usage.aiUsageExhausted") : undefined} unsent={edits.unsent[point.id]} onUnsentTaken={takeUnsent}
      waiting={!edits.ready} onSend={(said, taken) => edits.send(point.id, shown, said, taken)} onGoTo={(place) => edits.goTo(point.id, place)} onClose={edits.close}
      thoughts={<PointThoughts outlinePoint={point} thoughts={thoughts} sectionColors={colors} />} thoughtCount={thoughts.length}
      planScrollKey={changes ? at?.id : undefined}
      planTools={<>
        {toggleChanges("hidden sm:inline-block")}
        {versions && <PlanVersionTurn pointId={point.id} versions={versions} actions={texts.actions} comparable={false} />}
        <Button className="inline-flex h-8 w-8 items-center justify-center !p-0" variant={choosing || modified.length ? "section" : "default"} sectionColor={choosing || modified.length ? colors : undefined}
          disabled={busy || Boolean(versions?.settling) || (!choosing && !modified.length)} title={t(versions && choosing ? versionSaveLabel(versions) : "plan.save")}
          onClick={() => void (versions ? texts.actions.decide(point.id, save, { showsWhatGoes: false }) : save())}><Save className="h-4 w-4" /></Button>
      </>}
      plan={<div className="space-y-3 text-base">
        {before && <div className={`flex items-center justify-between gap-3 text-[13.5px] leading-5 text-gray-600 dark:text-gray-300 ${changes ? "" : "sm:hidden"}`}>
          {changes ? <PlanComparisonLegend goes={t("plan.edits.goes")} comes={t("plan.edits.comes")} /> : <span />}{toggleChanges("sm:hidden")}
        </div>}
        {nodes.map((node) => <div key={node.id} className={node.kind === "subPoint" ? `${LEVEL_INDENT} border-l-2 ${SECTION_TONE_CLASSES[sectionKey].border}` : ""}>
          {node.kind === "subPoint" && <h4 className={`mb-1 font-semibold ${SECTION_TONE_CLASSES[sectionKey].text}`}>{node.heading}</h4>}
          {changes && before
            ? <PlanComparison before={formatCell(node.id, before[node.id] ?? "")} after={formatCell(node.id, shown[node.id])} />
            : (shown[node.id] || nodes.length === 1) && <MarkdownRenderer markdown={formatCell(node.id, shown[node.id]) || noContentText} section={sectionKey} />}
        </div>)}
      </div>} />
  );
}

interface PlanSectionColumnsProps {
  sectionKey: SermonSectionKey;
  outlinePoints?: SermonPoint[];
  sectionColors: SectionColors;
  leftTestId: string;
  rightTestId: string;
}

const PlanSectionColumns = ({
  sectionKey,
  outlinePoints,
  sectionColors,
  leftTestId,
  rightTestId,
}: PlanSectionColumnsProps) => {
  const {
    registerPairRef,
    sermon,
    getThoughtsForSermonPoint,
    t,
  } = usePlanMainLayoutContext();

  const points = outlinePoints ?? [];
  /**
   * The saved text, read the SAME way the editor reads it.
   *
   * This used to come from `sermon.plan.<section>.outlinePoints` — the old field. Once text
   * moved to `planText`, that made the baseline lie in both directions: typing a value back
   * to what the OLD field held marked the card unchanged and disabled Save, and on a sermon
   * that has only the new shape the baseline was empty, so clearing a card could never be
   * saved either. Both are silent: the person presses nothing and loses the edit on leaving.
   */
  const savedTextByNodeId = readPlanText(sermon);
  const sectionToneClasses = SECTION_TONE_CLASSES[sectionKey];

  return (
    <div
      data-testid={`${sectionKey}-interleaved-section`}
      className={`lg:col-span-2 rounded-lg overflow-hidden break-words border ${sectionToneClasses.surface} py-3 ${OUTER_FRAME_SIDE[3]}`}
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {points.map((outlinePoint, pointIndex) => (
          <React.Fragment key={outlinePoint.id}>
            <div data-testid={leftTestId} className="h-full">
              <SermonPointCard
                ref={(el) => registerPairRef(sectionKey, outlinePoint.id, "left", el)}
                outlinePoint={outlinePoint}
                thoughts={getThoughtsForSermonPoint(outlinePoint.id)}
                sectionName={sectionKey}
              />
            </div>
            <div data-testid={rightTestId} className="h-full">
              <PlanOutlinePointEditor
                ref={(el) => registerPairRef(sectionKey, outlinePoint.id, "right", el)}
                outlinePoint={outlinePoint}
                sectionKey={sectionKey}
                sectionColors={sectionColors}
                savedTextByNodeId={savedTextByNodeId}
                pointIndex={pointIndex}
                sectionPoints={points}
              />
            </div>
          </React.Fragment>
        ))}
      </div>
      {points.length === 0 && (
        <p className={`mt-2 ${WORDS_IN_OUTER_FRAME} text-gray-500`}>{t(TRANSLATION_KEYS.PLAN.NO_SERMON_POINTS)}</p>
      )}
    </div>
  );
};

interface PlanSectionBlockProps {
  sectionKey: SermonSectionKey;
  outlinePoints?: SermonPoint[];
  sectionColors: SectionColors;
  sectionRef: React.RefObject<HTMLDivElement | null>;
  leftTestId: string;
  rightTestId: string;
}

const PlanSectionBlock = ({
  sectionKey,
  outlinePoints,
  sectionColors,
  sectionRef,
  leftTestId,
  rightTestId,
}: PlanSectionBlockProps) => {
  const {
    onSwitchToStructure,
    readOnly,
    sermon,
  } = usePlanMainLayoutContext();
  // An old sermon keeps a section's text whole, outside the cards; on a copy it is shown here,
  // where the person reads (the assembled plan shows it by the same rule).
  const legacyText = readOnly ? legacySectionText(sermon, sectionKey, readPlanText(sermon)) : "";

  // A section's header and its cards read as one group: 12px inside, 24px to the next section.
  return (
    <div className="space-y-3 lg:col-span-2">
      {/* Arrived at from Structure (`?section=`), the heading stops below the app's sticky bar, not behind it. */}
      <div ref={sectionRef} data-section={sectionKey} className="scroll-mt-20 lg:col-span-2">
        <SectionHeader
          section={sectionKey}
          onSwitchPage={onSwitchToStructure}
          readOnly={readOnly}
        />
        {legacyText && (
          <div data-testid="plan-legacy-section-text" className="mt-3 rounded-lg border bg-white p-4 dark:bg-gray-800">
            <MarkdownRenderer markdown={formatLegacyPlanHeadings(legacyText)} section={sectionKey} />
          </div>
        )}
      </div>
      <PlanSectionColumns
        sectionKey={sectionKey}
        outlinePoints={outlinePoints}
        sectionColors={sectionColors}
        leftTestId={leftTestId}
        rightTestId={rightTestId}
      />
    </div>
  );
};

export interface PlanMainLayoutProps {
  sermon: Sermon;
  sermonId: string;
  t: (key: string, options?: Record<string, unknown>) => string;
  noContentText: string;
  isLoading: boolean;
  generatingIds: Record<string, boolean>;
  /** Texts of the points that are not in the plan, and requests for a text that have no answer. */
  texts?: PlanPointTexts;
  edits?: PlanPointEdits;
  names?: PlanPointNames;
  aiBlocked: boolean;
  registerPairRef: RegisterPairedCardRef;
  introductionSectionRef: React.RefObject<HTMLDivElement | null>;
  mainSectionRef: React.RefObject<HTMLDivElement | null>;
  conclusionSectionRef: React.RefObject<HTMLDivElement | null>;
  generatedContent: Record<string, string>;
  userActionValues: Record<string, string>;
  foreignValuesBeforeAction: Record<string, { value: string }>;
  modifiedContent: Record<string, boolean>;
  savedSermonPoints: Record<string, boolean>;
  editModePoints: Record<string, boolean>;
  modalSermonPointId: string | null;
  setModalSermonPointId: React.Dispatch<React.SetStateAction<string | null>>;
  findSermonPointById: (outlinePointId: string) => SermonPoint | undefined;
  onThoughtSave: (updatedThought: Thought) => WriteSubmission;
  getThoughtsForSermonPoint: (outlinePointId: string) => Thought[];
  onGenerate: (outlinePointId: string) => Promise<unknown>;
  /**
   * Saves EVERY cell of one outline point at once — see `planNodes.ts`. The map is keyed
   * by node id (the point's own id and each sub-point's id), because a preacher filling a
   * skeleton edits several cells before pressing save, and sending only the point's own
   * text would silently drop the rest.
   */
  onSaveSermonPoint: (outlinePointId: string, contentByNodeId: Record<string, string>, section: keyof Plan) => Promise<boolean>;
  /** One cell (the point's own text or a sub-point's) between reading and writing. */
  onToggleEditMode: (nodeId: string, outlinePointId: string) => void;
  onSyncPairHeights: (section: SermonSectionKey, pointId: string) => void;
  onUpdateCombinedPlan: (outlinePointId: string, content: string, section: SermonSectionKey) => void;
  onAuthorCell?: (nodeId: string) => void;
  setGeneratedContent: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setModifiedContent: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onSwitchToStructure: () => void;
  /** A copy for reading (device storage silent): the plan is shown, nothing on it can be changed. */
  readOnly?: boolean;
}

export default function PlanMainLayout({
  sermon,
  sermonId,
  t,
  noContentText,
  isLoading,
  generatingIds,
  texts = NO_TEXTS,
  edits,
  names,
  aiBlocked,
  registerPairRef,
  introductionSectionRef,
  mainSectionRef,
  conclusionSectionRef,
  generatedContent,
  userActionValues,
  foreignValuesBeforeAction,
  modifiedContent,
  savedSermonPoints,
  editModePoints,
  modalSermonPointId,
  setModalSermonPointId,
  findSermonPointById,
  onThoughtSave,
  getThoughtsForSermonPoint,
  onGenerate,
  onSaveSermonPoint,
  onToggleEditMode,
  onSyncPairHeights,
  onUpdateCombinedPlan,
  onAuthorCell,
  setGeneratedContent,
  setModifiedContent,
  onSwitchToStructure,
  readOnly = false,
}: PlanMainLayoutProps) {
  const introOutline = sermon.outline?.introduction;
  const mainOutline = sermon.outline?.main;
  const conclusionOutline = sermon.outline?.conclusion;

  const contextValue: PlanMainLayoutContextValue = {
    sermon,
    formatCell: legacyPlanCellFormatter(sermon),
    isLoading,
    generatingIds,
    texts,
    edits: readOnly ? undefined : edits,
    names: readOnly ? undefined : names,
    aiBlocked,
    registerPairRef,
    generatedContent,
    sermonId,
    noContentText,
    t,
    userActionValues,
    foreignValuesBeforeAction,
    modifiedContent,
    savedSermonPoints,
    editModePoints,
    getThoughtsForSermonPoint,
    onGenerate,
    onOpenFragmentsModal: setModalSermonPointId,
    onSaveSermonPoint,
    onToggleEditMode,
    onSyncPairHeights,
    onUpdateCombinedPlan,
    onAuthorCell,
    setGeneratedContent,
    setModifiedContent,
    onSwitchToStructure,
    readOnly,
  };

  return (
    <PlanMainLayoutContext.Provider value={contextValue}>
      <PlanPartColors ownerId={sermon.userId}>
      <div data-testid="sermon-plan-page-container">
        <ProgressSidebar
          outline={sermon.outline || { introduction: [], main: [], conclusion: [] }}
          filledPointIds={savedSermonPoints}
        />
        <PlanMarkdownGlobalStyles variant="main" />
        <div className={`${BOARD_EDGE}`}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <PlanSectionBlock
              sectionKey={SECTION_NAMES.INTRODUCTION}
              outlinePoints={introOutline}
              sectionColors={SERMON_SECTION_COLORS.introduction}
              sectionRef={introductionSectionRef}
              leftTestId="plan-introduction-left-section"
              rightTestId="plan-introduction-right-section"
            />

            <PlanSectionBlock
              sectionKey={SECTION_NAMES.MAIN}
              outlinePoints={mainOutline}
              sectionColors={SERMON_SECTION_COLORS.mainPart}
              sectionRef={mainSectionRef}
              leftTestId="plan-main-left-section"
              rightTestId="plan-main-right-section"
            />

            <PlanSectionBlock
              sectionKey={SECTION_NAMES.CONCLUSION}
              outlinePoints={conclusionOutline}
              sectionColors={SERMON_SECTION_COLORS.conclusion}
              sectionRef={conclusionSectionRef}
              leftTestId="plan-conclusion-left-section"
              rightTestId="plan-conclusion-right-section"
            />
          </div>

          {edits?.openId && !readOnly && (() => {
            const sectionKey = ([SECTION_NAMES.INTRODUCTION, SECTION_NAMES.MAIN, SECTION_NAMES.CONCLUSION] as const).find((key) => sermon.outline?.[key]?.some(({ id }) => id === edits.openId));
            const point = findSermonPointById(edits.openId);
            return point && sectionKey ? <PointEdits key={point.id} point={point} sectionKey={sectionKey} edits={edits} /> : null;
          })()}

          {modalSermonPointId && !readOnly && (() => {
            const outlinePoint = findSermonPointById(modalSermonPointId);
            if (!outlinePoint) return null;
            return (
              <KeyFragmentsModal
                subject={JSON.stringify([sermon?.userId, sermonId])}
                data-testid="key-fragments-modal-instance"
                isOpen={!!modalSermonPointId}
                onClose={() => setModalSermonPointId(null)}
                outlinePoint={outlinePoint}
                thoughts={getThoughtsForSermonPoint(modalSermonPointId)}
                onThoughtSave={onThoughtSave}
              />
            );
          })()}
        </div>
      </div>
      </PlanPartColors>
    </PlanMainLayoutContext.Provider>
  );
}
