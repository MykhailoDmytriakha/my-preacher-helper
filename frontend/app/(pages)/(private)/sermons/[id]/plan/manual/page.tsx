"use client";


import { Save } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import React, { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ScriptureLinksInWindow } from "@/components/bible/VerseWindow";
import MarkdownDisplay from "@/components/MarkdownDisplay";
import PlanVolumeSelector from "@/components/plan/PlanVolumeSelector";
import { ProgressSidebar } from "@/components/plan/ProgressSidebar";
import { RecordUnavailable } from "@/components/RecordUnavailable";
import { OutlineWriteRecovery } from '@/components/sermon/OutlineWriteRecovery';
import { structureChoicePending } from '@/components/sermon/structureChoicePending';
import { SermonDetailSkeleton } from "@/components/skeletons/SermonDetailSkeleton";
import hoverActions from "@/components/ui/HoverActions.module.css";
import { DataDocumentProvider, useDataEngine } from '@/data-engine/react.client';
import { useRouteId } from "@/hooks/useRouteId";
import { sermonLanguage } from "@/utils/documentLanguage";
import { notePlanFiledNotes, notePlanReminder } from "@/utils/notePlan";
import { BOARD_EDGE, INNER_FRAME_SIDE, LEVEL_INDENT, OUTER_FRAME_SIDE, PAGE_SIDE, WORDS_IN_OUTER_FRAME } from '@/utils/phoneWidth';
import { legacyPlanCellFormatter, legacySectionText, readPlanText, renderPlanForReading } from "@/utils/planText";
import { writeFailureTranslationKey } from "@/utils/writeRecovery";
import { useTranslation } from "@locales/useTranslation";

import { useEngineSermonSource } from "../../hooks/useEngineSermonSource";
import { SECTION_TONE_CLASSES } from "../constants";
import { copyFormattedFromElement } from "../copyFormattedFromElement";
import { mergeOrphans, OrphanedPlanText, orphanedCells } from "../OrphanedPlanText";
import { PlanCellDocument, PlanCellEditor } from "../PlanCellEditor";
import { PlanCellEditToggle } from "../PlanCellEditToggle";
import { savedPlanCells } from "../planDraftCheckpoint";
import PlanImmersiveView from "../PlanImmersiveView";
import { PlanModeHistory, PlanModeStatus, usePlanRecovery, type PlanRecovery } from '../PlanModeStatus';
import { planNodesForPoint, pointHasContent } from "../planNodes";
import PlanOverlayPortal from "../PlanOverlayPortal";
import PlanPageHeader from "../PlanPageHeader";
import { PlanVersionCell, PlanVersionNotes, PlanVersionTurn, versionSaveLabel } from "../PlanPointVersions";
import PlanPreachingView from "../PlanPreachingView";
import { PlanWriterContext } from "../planWriter";
import useCopyFormattedContent from "../useCopyFormattedContent";
import { useEnginePlanWriter } from "../useEnginePlanWriter";
import { usePlanDraftSources } from "../usePlanDraftSources";
import { usePlanPointVersions, type PlanVersionActions, type ShownVersions } from "../usePlanPointVersions";
import usePlanViewMode, { usePlanScreenOnCopy } from "../usePlanViewMode";


import { AddNodeButton, DeleteNodeButton } from "./NodeControls";
import { NoteNodeText, NotePlanWorkspace, NotePointActions, NotePointGenerateButton, NoteNodeReminder } from "./NotePlanWorkspace";
import { useManualConspectus, type ManualConspectus } from "./useManualConspectus";

import type { PlanTimerState, SermonSectionKey } from "../types";
import type { Sermon, SermonPoint } from "@/models/models";

const NO_PLAN_CONTENT_KEY = "plan.noContent";

/**
 * THE HAND-WRITTEN CONSPECTUS — a screen of its own, not a mode of the other one.
 *
 * The two editors answer different questions. The paired screen shows what a point was
 * BUILT FROM (its thoughts) beside the text generated from them. This one is a FORM: the
 * outline is the skeleton and the work is filling it in, cell by cell, with no thoughts
 * to show and nothing to generate.
 *
 * They were one file with flags for a while, and every change had to be reasoned about
 * twice. What they genuinely share is only what the owner drew: the storage (text keyed
 * by node id), the assembly into markdown, and the read-only view — not the editor.
 */

const SECTIONS: SermonSectionKey[] = ["introduction", "main", "conclusion"];

interface ManualPointCardProps {
  point: SermonPoint;
  index: number;
  section: SermonSectionKey;
  conspectus: ManualConspectus;
  onAuthorCell: (nodeId: string) => void;
  /** The text each cell shows — the editor's cells, or the document itself on a copy for reading. */
  text: Record<string, string>;
  noteMode?: boolean;
  /** A copy for reading: the card shows its text and offers no editor, rename, save or delete. */
  readOnly?: boolean;
  awaitingChoice: boolean;
  /** Scratch notes filed on each node, read with the node's reminder (`notePlanFiledNotes`). */
  filedNotes?: Record<string, string[]>;
  /** Cells open for writing, each on its own, by the switch standing with its text. */
  editingIds: Readonly<Record<string, boolean>>;
  onSetEditing: (nodeIds: string[], editing: boolean) => void;
  /** Words of this point left on the device without a save, beside the text that stands (`planVersions.ts`). */
  versions?: ShownVersions;
  versionActions: PlanVersionActions;
  format: (nodeId: string, markdown: string) => string;
}

/**
 * A HEADING THAT CAN BE REWRITTEN IN PLACE.
 *
 * The wording of a point is refined while its text is being written — that is when you find
 * out what it is really about. Until now the only way to change it was to leave for the
 * structure editor and come back, so plans here carried headings their author had outgrown.
 *
 * Enter and leaving the field commit; Escape restores what was there. An empty name is never
 * committed: a nameless point is unreachable in every list, and clearing the field is never a
 * request for that.
 */
const EditableTitle = ({
  value,
  onRename,
  className,
  ariaLabel,
}: {
  value: string;
  onRename: (next: string) => void;
  className?: string;
  ariaLabel: string;
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (!next || next === value) {
      setDraft(value);
      return;
    }
    onRename(next);
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => { setDraft(value); setEditing(true); }}
        aria-label={ariaLabel}
        className={`min-w-0 truncate rounded px-1 text-left hover:bg-black/5 dark:hover:bg-white/10 ${className ?? ""}`}
      >
        {value}
      </button>
    );
  }

  return (
    <input
      autoFocus
      value={draft}
      aria-label={ariaLabel}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        // Disabling the enclosing fieldset can move focus to the comparison. Keep the unfinished title.
        if (!event.currentTarget.matches(':disabled')) commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); commit(); }
        if (event.key === "Escape") { setDraft(value); setEditing(false); }
      }}
      className={`min-w-0 flex-1 rounded border border-gray-300 bg-white px-1 py-0.5 text-inherit dark:border-gray-600 dark:bg-gray-900 ${className ?? ""}`}
    />
  );
};

const ManualPointCard = ({ point, index, section, conspectus, onAuthorCell, text, noteMode, readOnly = false, awaitingChoice, filedNotes,
  editingIds, onSetEditing, versions: allVersions, versionActions, format }: ManualPointCardProps) => {
  const { t } = useTranslation();
  // The keyboard follows the switch: it moves to the toolbar's end on opening, back to the corner on closing.
  const [switchedId, setSwitchedId] = useState<string | null>(null);
  const setCellEditing = (nodeId: string, editing: boolean) => {
    setSwitchedId(nodeId);
    onSetEditing([nodeId], editing);
  };
  const tone = SECTION_TONE_CLASSES[section];

  const nodes = planNodesForPoint(point, index);
  const nodeIds = nodes.map((node) => node.id);

  // "Nothing changed" is what disables saving — NOT "nothing is written". Emptying the
  // last cell is a legitimate edit, and gating on content left the old server text
  // impossible to remove.
  const isModified = nodeIds.some((id) => conspectus.modifiedNodeIds[id]);
  /** Other texts of the point, and the one of them that is on the screen: undefined while there is nothing to decide. */
  const versions = readOnly ? undefined : allVersions;
  const looked = versions && versions.shown.kind !== "standing" ? versions : undefined;
  const firstCompared = nodeIds.find((id) => looked && id in looked.shown.cells);
  const choosing = Boolean(versions && !versions.writing);
  const isLit = isModified || choosing;
  const save = () => conspectus.savePoint(point.id, section, nodeIds);

  return (
    <div className={`h-full rounded-lg border bg-white py-4 ${INNER_FRAME_SIDE[4]} shadow-sm dark:bg-gray-800`}>
      <h3 className={`mb-2 flex items-center justify-between gap-2 text-lg font-semibold ${tone.text} ${hoverActions.row}`}>
        <span className="flex min-w-0 flex-1 items-baseline gap-1">
          <span className="shrink-0 opacity-60">{index + 1}.</span>
          {readOnly ? <span className="min-w-0 truncate px-1">{point.text}</span> : <EditableTitle
            value={point.text}
            ariaLabel={t("plan.renamePoint")}
            onRename={(next) => conspectus.renamePoint(point.id, next)}
            // On a phone the versions leave the name a third of the line: it goes on to the next one instead of being cut.
            className={versions && "max-sm:whitespace-normal"}
          />}
        </span>
        {!readOnly && <div className="flex shrink-0 items-center gap-2">
          {versions && <PlanVersionTurn pointId={point.id} versions={versions} actions={versionActions} />}
          {noteMode && <NotePointGenerateButton point={point} section={section} />}
          <button
            type="button"
            onClick={() => void (versions ? versionActions.decide(point.id, save) : save())}
            disabled={!isLit || Boolean(versions?.settling) || (choosing && awaitingChoice) || nodeIds.some(id => conspectus.busyNodeIds.has(id))}
            /**
             * THE SAME SIGNAL AS THE PAIRED SCREEN: the button lights up in the section's
             * colour while something is unsaved. Two screens over one plan teaching different
             * things about "is my work stored" is how a card gets left behind.
             */
            className={`inline-flex h-8 items-center rounded-md px-2 py-1 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              isLit
                ? `${tone.saveButton} text-white`
                : "bg-gray-200 text-gray-800 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
            }`}
            title={t(versions && choosing ? versionSaveLabel(versions) : "plan.save")}
            aria-label={t(versions && choosing ? versionSaveLabel(versions) : "plan.save")}
          >
            <Save className="h-4 w-4" />
          </button>
          <DeleteNodeButton
            disabled={conspectus.busyNodeIds.size > 0}
            title={t("plan.deletePoint")}
            className={editingIds[point.id] ? undefined : hoverActions.actions}
            armedTitle={t("plan.deletePointConfirm")}
            armedLabel={t("plan.deleteConfirm")}
            onDelete={() => void conspectus.deletePoint(point.id)}
          />
        </div>}
      </h3>

      {versions && <PlanVersionNotes versions={versions} />}
      {noteMode && <NotePointActions point={point} />}
      <div className="space-y-3">
        {nodes.map((node) => (
          <div
            key={node.id}
            className={node.kind === "subPoint" ? `${LEVEL_INDENT} border-l-2 ${tone.border}` : ""}
          >
            {node.kind === "subPoint" && (
              // The sub-point's heading row has the point's own frame: title left, the same
              // actions right at the same size — whichever mode leaves out the generate button.
              <h4 className={`mb-2 flex items-center justify-between gap-2 text-base font-semibold ${tone.text} ${hoverActions.row}`}>
                <span className="flex min-w-0 flex-1 items-baseline gap-1">
                  <span className="shrink-0 opacity-60">{node.label}</span>
                  {readOnly ? <span className="min-w-0 truncate px-1">{node.heading}</span> : <EditableTitle
                    value={node.heading}
                    ariaLabel={t("plan.renameSubPoint")}
                    onRename={(next) => conspectus.renameSubPoint(point.id, node.id, next)}
                  />}
                </span>
                {!readOnly && <div className="flex shrink-0 items-center gap-2">
                  {noteMode && <NotePointGenerateButton point={point} section={section} targetNodeId={node.id} />}
                  <DeleteNodeButton
                    disabled={conspectus.busyNodeIds.size > 0}
                    title={t("plan.deleteSubPoint")}
                    className={editingIds[node.id] ? undefined : hoverActions.actions}
                    armedTitle={t("plan.deleteSubPointConfirm")}
                    armedLabel={t("plan.deleteConfirm")}
                    onDelete={() => void conspectus.deleteSubPoint(point.id, node.id)}
                  />
                </div>}
              </h4>
            )}
            {noteMode && node.kind === 'subPoint' && <NotePointActions point={point} targetNodeId={node.id} />}
            {noteMode && <NoteNodeReminder
              text={notePlanReminder(node.id, node.kind === 'point' ? point.note : point.subPoints?.find((sub) => sub.id === node.id)?.note, filedNotes)}
              hasPlan={Boolean(text[node.id]?.trim())}
            />}
            <NoteNodeText point={point} nodeId={node.id}>
              {editingIds[node.id] && !readOnly && !looked ? (
                <PlanCellEditor
                  nodeId={node.id}
                  acceptsInput={() => !conspectus.isTransferringText(node.id)}
                  toolbarEnd={<PlanCellEditToggle editing takeFocus={switchedId === node.id} onToggle={() => setCellEditing(node.id, false)} />}
                  editable={!awaitingChoice && !conspectus.busyNodeIds.has(node.id)}
                  value={conspectus.contentByNodeId[node.id] ?? ""}
                  confirmedTextTransfer={conspectus.rescuedAppend?.nodeId === node.id ? conspectus.rescuedAppend.append : undefined}
                  valueBeforeUserAction={conspectus.foreignValuesBeforeAction[node.id]}
                  valueIsUserAction={conspectus.userActionValues[node.id] !== undefined && conspectus.userActionValues[node.id] === conspectus.contentByNodeId[node.id]}
                  placeholder={t(NO_PLAN_CONTENT_KEY)}
                  minHeight={node.kind === "subPoint" ? "90px" : "120px"}
                  onChange={(text) => {
                    onAuthorCell(node.id);
                    return conspectus.setNodeContent(node.id, text);
                  }}
                />
              ) : (
                <div className={`flow-root rounded-md border border-gray-200 bg-gray-50/70 py-4 ${INNER_FRAME_SIDE[4]} dark:border-gray-700/70 dark:bg-gray-900/20`}>
                  {/* A comparison is for looking, and the text of the plan under his own words is to go back to: neither is written in. */}
                  {!readOnly && !versions?.settling && !looked?.compared && looked?.shown.kind !== "saved" && <PlanCellEditToggle editing={false} className="float-right -mr-2 -mt-2 ml-2"
                    takeFocus={switchedId === node.id} onToggle={() => looked ? void versionActions.write(point.id, node.id) : setCellEditing(node.id, true)} />}
                  {looked ? <PlanVersionCell nodeId={node.id} versions={looked} format={format} legend={node.id === firstCompared}>
                    {(markdown) => <MarkdownDisplay content={markdown.trim() ? markdown : t(NO_PLAN_CONTENT_KEY)} />}
                  </PlanVersionCell> : <MarkdownDisplay content={text[node.id] || t(NO_PLAN_CONTENT_KEY)} />}
                </div>
              )}
            </NoteNodeText>
          </div>
        ))}

        {!readOnly && <AddNodeButton
          label={t("plan.addSubPoint")}
          placeholder={t("plan.addSubPointPlaceholder")}
          confirmLabel={t("plan.addConfirm")}
          cancelLabel={t("plan.addCancel")}
          onAdd={(text) => conspectus.addSubPoint(point.id, text)}
        />}
      </div>
    </div>
  );
};

/**
 * The engine reads this sermon from its document and writes through the engine plan writer;
 * the screen itself is the same (see planWriter.ts).
 */
export default function ManualConspectusPage() {
  const sermonId = useRouteId();
  return sermonId
    ? <DataDocumentProvider resource={{ collection: 'sermons', id: sermonId }} options={{ readOnlyCopy: true }}><EngineManualConspectusPage sermonId={sermonId} /></DataDocumentProvider>
    : null;
}

function EngineManualConspectusPage({ sermonId }: { sermonId: string }) {
  const { owner } = useDataEngine();
  const source = useEngineSermonSource(sermonId);
  const { writer, outlineRecovery } = useEnginePlanWriter(sermonId, owner);
  const { document } = source;
  const recovery = usePlanRecovery(document);
  // The read-only screen stands where the separate reader stood, as its own tree — except while preaching
  // (`usePlanScreenOnCopy`): the pulpit view keeps its tree and its timer. Only the tree: inside it a copy is
  // still a copy — its drafts stay frozen and the pulpit shows the copy's words, as before the timer fix.
  // DeviceStorageNotice says why it is read-only.
  const onCopy = usePlanScreenOnCopy(document.readOnly);
  return <OutlineWriteRecovery key={`${owner}:${sermonId}`} owner={owner} sermonId={sermonId} {...outlineRecovery}><PlanWriterContext.Provider value={writer}>
    <PlanModeStatus document={document} recovery={recovery} />
    <PlanCellDocument.Provider value={document}>
      <ManualConspectusContent key={onCopy ? 'copy' : 'editor'} source={source} recovery={recovery} readOnly={document.readOnly} />
    </PlanCellDocument.Provider>
  </PlanWriterContext.Provider></OutlineWriteRecovery>;
}

type SermonSource = ReturnType<typeof useEngineSermonSource>;

function ManualConspectusContent({ source, recovery, readOnly: copyReadOnly = false }: {
  source: SermonSource; recovery: PlanRecovery; readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const sermonId = useRouteId();
  const router = useRouter();
  const { sermon, loading } = source;
  const { owner } = useDataEngine();
  const unavailable = source.document.presence?.kind === 'absent' || source.document.presence?.kind === 'deleting';
  const readOnly = copyReadOnly || unavailable;
  const [timerState, setTimerState] = useState<PlanTimerState | null>(null);
  const searchParams = useSearchParams();
  const noteMode = searchParams.get('source') === 'note';
  const confirmedRevision = source.document.confirmed?.metadata?.revision;
  const conspectus = useManualConspectus({
    sermon, confirmedRevision, t, mode: noteMode ? 'note' : 'manual',
    retainOrphan: recovery.retainOrphan,
    draftScope: { owner, sermonId, frozen: copyReadOnly, state: source.document.state, backupAuthority: source.document },
  });
  const { draft, livePlanNodes } = conspectus;
  /**
   * On a copy for reading the text comes straight from the document, as the reader drew it: the
   * editor's cells are merged over time and would keep text a newer copy no longer has.
   */
  const storedText = useMemo(() => readPlanText(sermon), [sermon]);
  const checkpoint = source.document.state?.checkpoint;
  const savedText = useMemo(() => savedPlanCells(storedText, checkpoint), [storedText, checkpoint]);
  const filedNotes = useMemo(() => (sermon ? notePlanFiledNotes(sermon) : {}), [sermon]);
  const shownText = copyReadOnly ? storedText : conspectus.contentByNodeId;

  /**
   * WHICH POINTS THE FULLNESS MAP SHOULD LIGHT UP.
   *
   * Written, not saved: the map is read while typing, and a cell whose text is still on its
   * way to the server is work already done as far as the person looking at the strip is
   * concerned. Sub-point cells count for their point — `pointHasContent` is the rule the
   * cards themselves are built from, so the strip cannot disagree with what is on screen.
   */
  const filledPointIds = useMemo(() => {
    const filled: Record<string, boolean> = {};
    SECTIONS.forEach((section) => {
      (sermon?.outline?.[section] ?? []).forEach((point) => {
        filled[point.id] = pointHasContent(point, shownText);
      });
    });
    return filled;
  }, [sermon?.outline, shownText]);

  /** Cells open for writing: the card holds the switch, the page knows which points a new text must not cover. */
  const [editingIds, setEditingIds] = useState<Record<string, boolean>>({});
  const setCellsEditing = (nodeIds: string[], editing: boolean) =>
    setEditingIds((previous) => ({ ...previous, ...Object.fromEntries(nodeIds.map((id) => [id, editing])) }));
  const cellsOfPoint = (pointId: string) => {
    const point = SECTIONS.flatMap((section) => sermon?.outline?.[section] ?? []).find(({ id }) => id === pointId);
    return point ? planNodesForPoint(point).map((node) => node.id) : [];
  };
  /** Words left on this device without a save stand in their own point, as on the paired screen (`planVersions.ts`). */
  const confirmedText = useMemo(() => {
    const confirmed = source.document.confirmed?.value as unknown as Sermon | undefined;
    return confirmed && readPlanText(confirmed);
  }, [source.document.confirmed]);
  const deviceTexts = usePlanDraftSources({
    owner, sermonId, outline: sermon?.outline, confirmed: confirmedText, recovery, legacy: draft, enabled: !readOnly,
  });
  const standingWords = (cells: Record<string, string>) =>
    Object.fromEntries(Object.keys(cells).map((id) => [id, conspectus.contentByNodeId[id] ?? ""]));
  const { versions, actions: versionActions, question: versionQuestion } = usePlanPointVersions({
    sermonId, revision: confirmedRevision, sources: deviceTexts.sources, saved: savedText, visible: conspectus.contentByNodeId,
    cellsOf: cellsOfPoint, isWriting: (pointId) => cellsOfPoint(pointId).some((id) => editingIds[id]),
    isUnsaved: (nodeId) => Boolean(conspectus.modifiedNodeIds[nodeId]), setWriting: setCellsEditing,
    lay: (_pointId, cells) => conspectus.layProposal(cells, standingWords(cells)),
    take: async (_pointId, cells) => {
      const applying = conspectus.applyProposal(cells, standingWords(cells));
      if (!applying) {
        toast.info(t("plan.versions.changed"));
        return false;
      }
      try {
        // A save another device answered differently is asked about above the plan; the words are kept there.
        const saved = await applying;
        if (saved) toast.success(t("plan.pointSaved"));
        return saved;
      } catch (error) {
        toast.error(t(writeFailureTranslationKey(error, "errors.failedToSavePoint")));
        return false;
      }
    },
  });
  const awaitingChoice = !readOnly && structureChoicePending(source.document);
  /** Unsaved text whose card is gone — typed here, or left by an earlier session — kept in sight. */
  const orphans = mergeOrphans(
    orphanedCells(conspectus.contentByNodeId, conspectus.modifiedNodeIds, livePlanNodes),
    readOnly ? draft.orphaned : deviceTexts.orphaned
  );

  /**
   * Reading and preaching from the conspectus belong to BOTH editors — see
   * `PlanPageHeader`. The assembled text comes from what was stored, so this screen
   * shows exactly the document the pulpit view will show.
   */
  const {
    openOverlay,
    overlayReturnFocus,
    openImmersive,
    openPreaching,
    openPreachingByThoughts,
    close: closePlanView,
    isOverlay,
    isImmersive,
    isPreaching,
    isByThoughts,
  } = usePlanViewMode();
  /**
   * WHAT IS ON SCREEN IS WHAT GETS READ, PREACHED AND EXPORTED.
   *
   * The stored text is the baseline; whatever is being typed right now is laid over it, so
   * a paragraph written a moment ago is already in the pulpit view and in every export
   * instead of appearing only after a save.
   */
  const combinedPlan = useMemo(
    () => renderPlanForReading(sermon, shownText),
    [sermon, shownText]
  );
  const noContentText = t(NO_PLAN_CONTENT_KEY);
  const formatCell = useMemo(() => legacyPlanCellFormatter(sermon), [sermon]);

  /**
   * Copying belongs to the document, not to the editor that produced it. This screen used
   * to be handed a no-op: the button rendered enabled, copied nothing and reported nothing.
   */
  const overlayContentRef = useRef<HTMLDivElement | null>(null);
  const immersiveContentRef = useRef<HTMLDivElement | null>(null);
  const { status: overlayCopyStatus, runCopy: runOverlayCopy } = useCopyFormattedContent({ t });
  const { status: immersiveCopyStatus, runCopy: runImmersiveCopy } = useCopyFormattedContent({ t });

  const { modifiedNodeIds, hasPendingDeletion, saveBeforeLeaving } = conspectus;
  const hasUnsaved = Object.values(modifiedNodeIds).some(Boolean);
  React.useEffect(() => {
    const warnIfUnsaved = (event: BeforeUnloadEvent) => {
      if (!hasUnsaved && !hasPendingDeletion()) return;
      event.preventDefault();
      event.returnValue = " ";
    };
    window.addEventListener("beforeunload", warnIfUnsaved);
    return () => window.removeEventListener("beforeunload", warnIfUnsaved);
  }, [hasPendingDeletion, hasUnsaved]);

  const leaving = useRef(false);
  const guardUnsavedNavigation = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!hasUnsaved && !hasPendingDeletion()) return;

    event.preventDefault();
    if (leaving.current) return;
    const href = event.currentTarget.getAttribute("href");
    if (href === null) return;
    leaving.current = true;
    void saveBeforeLeaving().then(saved => {
      if (saved) router.push(href);
    }).finally(() => { leaving.current = false; });
  };

  if (!sermon) {
    return <RecordUnavailable presence={source.document.presence} checking={loading}
      pageLoading={loading && orphans.length === 0} loadingFallback={<SermonDetailSkeleton />}
      onBack={() => router.push('/sermons')} onRetry={source.refreshSermon}>
      <OrphanedPlanText subject={JSON.stringify([owner, sermonId])} cells={orphans} readOnly structureKnown={false} onDiscard={() => undefined} />
    </RecordUnavailable>;
  }

  if (isImmersive) {
    return (
      <PlanImmersiveView
        sermon={sermon}
        combinedPlan={combinedPlan}
        t={t}
        timerState={null}
        isPreachingMode={isPreaching}
        noContentText={noContentText}
        copyStatus={immersiveCopyStatus}
        immersiveContentRef={immersiveContentRef}
        onCopy={() => runImmersiveCopy(() => copyFormattedFromElement(immersiveContentRef.current))}
        onOpenPlanOverlay={openOverlay}
        onClosePlanView={closePlanView}
      />
    );
  }

  if (isPreaching) {
    return (
      <PlanPreachingView
        sermon={sermon}
        combinedPlan={combinedPlan}
        t={t}
        timerState={timerState}
        isPlanPreaching
        byThoughts={isByThoughts}
        planViewMode="preaching"
        noContentText={noContentText}
        preachingDuration={null}
        onTimerStateChange={setTimerState}
        onTimerFinished={() => undefined}
        onSetDuration={() => undefined}
      />
    );
  }

  return (
    <div className={`space-y-6 py-4 ${PAGE_SIDE[4]}`}>
      {versionQuestion}
      {unavailable && <RecordUnavailable presence={source.document.presence}
        onBack={() => router.push('/sermons')} onRetry={source.refreshSermon} />}
      <PlanOverlayPortal
        returnFocusTo={overlayReturnFocus}
        isPlanOverlay={isOverlay}
        sermon={sermon}
        combinedPlan={combinedPlan}
        t={t}
        timerState={null}
        isPreachingMode={false}
        noContentText={noContentText}
        copyStatus={overlayCopyStatus}
        planOverlayContentRef={overlayContentRef}
        onCopy={() => runOverlayCopy(() => copyFormattedFromElement(overlayContentRef.current))}
        onOpenPlanImmersive={openImmersive}
        onClosePlanView={closePlanView}
      />

      {/* The shared header — see `PlanPageHeader`. The link to the assembled plan that used
          to sit up here is gone: the mode switch inside the header leads to the same screen,
          and two doors to one place is what made the row ahead of it uneven. */}
      {/* The sermon's verse and a reference in a cell open over the page; the window's way to the Bible saves the
          cells first. Editing a cell is typing: the editor shows no links. */}
      <ScriptureLinksInWindow writtenIn={sermonLanguage(sermon)} beforeSwitch={saveBeforeLeaving}>
        <PlanPageHeader
        modeHistory={<PlanModeHistory document={source.document} sermonId={sermonId} />}
          sermon={sermon}
          sermonId={sermonId}
          mode={noteMode ? "note" : "manual"}
          combinedPlan={combinedPlan}
          shownPlanText={shownText}
          t={t}
          onLeave={guardUnsavedNavigation}
          beforeSwitch={saveBeforeLeaving}
          onRequestPlanOverlay={openOverlay}
          onStartPreachingMode={openPreaching}
          onPreachByThoughts={openPreachingByThoughts}
          readOnly={readOnly}
        />

      <OrphanedPlanText
      subject={JSON.stringify([sermon?.userId, sermonId])}
        cells={orphans}
        busyNodeIds={conspectus.busyNodeIds}
        storedSermon={source.confirmedSermon}
        storedRevision={confirmedRevision}
        liveIds={livePlanNodes}
        readOnly={readOnly}
        onDiscard={(cells) => {
          draft.forget(cells);
          conspectus.discardCells(cells.filter(cell => !cell.copyKey).map(cell => cell.id));
        }}
      />

      {awaitingChoice && <p role="status" className="text-sm font-medium">{t('structure.answerBeforeEditing')}</p>}
      {/* Keep the same editors and their uncommitted input while the person answers above. */}
      <fieldset className="min-w-0 space-y-6" disabled={awaitingChoice}>
      {/* Generating from the note writes the plan, so a copy for reading keeps only the note's reminders. */}
      <NotePlanWorkspace key={`${sermon.id}:${noteMode}`} enabled={noteMode && !readOnly} sermon={sermon} conspectus={conspectus}
        confirmedPlanText={(source.document.confirmed?.value as unknown as Sermon | undefined)?.planText}>
      {SECTIONS.map((section) => {
        const points = sermon.outline?.[section] ?? [];
        const tone = SECTION_TONE_CLASSES[section];
        // An old sermon keeps a section's text whole, outside the cards; on a copy it is shown where
        // the person reads, by the rule the assembled plan uses.
        const legacyText = readOnly ? legacySectionText(sermon, section, readPlanText(sermon)) : "";

        return (
          <section key={section} className={`${BOARD_EDGE} rounded-lg border py-3 ${OUTER_FRAME_SIDE[3]} ${tone.surface}`}>
            <div className={`mb-3 ${WORDS_IN_OUTER_FRAME} flex flex-wrap items-center gap-x-4 gap-y-2`}>
              <h2 className={`min-w-0 flex-1 text-xl font-semibold ${tone.text}`}>{t(`sections.${section}`)}</h2>
              {noteMode && !readOnly && <PlanVolumeSelector part={section} className="w-full sm:w-auto" />}
            </div>
            {legacyText && (
              <div data-testid="plan-legacy-section-text" className={`mb-4 rounded-md border border-gray-200 bg-white py-4 ${INNER_FRAME_SIDE[4]} dark:border-gray-700/70 dark:bg-gray-800`}>
                <MarkdownDisplay content={legacyText} />
              </div>
            )}

            <div className="space-y-4">
              {points.map((point, index) => (
                <ManualPointCard
                  key={point.id}
                  point={point}
                  index={index}
                  section={section}
                  conspectus={conspectus}
                  onAuthorCell={draft.markCellAuthored}
                  text={shownText}
                  noteMode={noteMode}
                  readOnly={readOnly}
                  awaitingChoice={awaitingChoice}
                  filedNotes={filedNotes}
                  editingIds={editingIds}
                  onSetEditing={setCellsEditing}
                  versions={versions[point.id]}
                  versionActions={versionActions}
                  format={formatCell}
                />
              ))}
            </div>

            {!readOnly && <AddNodeButton
              className={`mt-3 ${WORDS_IN_OUTER_FRAME}`}
              label={t("plan.addPoint")}
              placeholder={t("plan.addPointPlaceholder")}
              confirmLabel={t("plan.addConfirm")}
              cancelLabel={t("plan.addCancel")}
              onAdd={(text) => conspectus.addPoint(section, text)}
            />}
          </section>
        );
      })}
      </NotePlanWorkspace>
      </fieldset>
      </ScriptureLinksInWindow>
      {/* The immersive and preaching views return above, so the strip stays out of them —
          nobody standing in front of a congregation needs a progress readout. */}
      <ProgressSidebar
        outline={sermon.outline || { introduction: [], main: [], conclusion: [] }}
        filledPointIds={filledPointIds}
      />
    </div>
  );
}
