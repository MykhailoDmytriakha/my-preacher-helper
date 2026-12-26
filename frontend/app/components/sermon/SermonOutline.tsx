import { ChevronDownIcon, PlusIcon } from '@heroicons/react/20/solid';
import { ArrowsUpDownIcon, Bars3Icon, CheckIcon, PencilIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { OUTLINE_ACCEPTS, OUTLINE_KINDS, OUTLINE_RIGHT_BAND, POINT_KIND, isOutlineKind, pointListId, subPointListId } from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { SubPointList } from '@/components/column/SubPointList';
import { OutlineTitleDraftNotices, outlineTitleDraftResource, OutlineTitleDraftScope, useNewOutlineTitleDraft, useOutlineTitleDraft } from '@/components/plan-editor/OutlineTitleDrafts';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import { useOutlineMoves } from '@/components/sermon/useOutlineMoves';
import planActions from '@/components/ui/HoverActions.module.css';
import { useConfirm } from '@/hooks/useConfirm';
import { MoverBoard, MoverGap, MoverGripItem, moverContainerProps, useMoverCarried, useMoverList, type MoverCarried } from '@/mover/react';
import { useAuth } from '@/providers/AuthProvider';
import { isOutlineCollisionError } from '@/services/sermons.client';
import { sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import { newClientId } from '@/utils/clientId';
import { projectOutlineAddition, type OutlineAddition } from '@/utils/outlineAddition';
import { OutlineCapture, type OutlineInputSequence } from '@/utils/outlineCapture';
import { lockedOutlinePointIds } from '@/utils/outlineLocks';
import { pageWidth } from '@/utils/pageWidth';
import { capitalizeFirstLetter, changedCapitalizedTitle, normalizeCapitalizedTitle } from '@/utils/textNormalization';
import { getSectionStyling } from '@/utils/themeColors';
import { getPreachOrderedThoughtsBySection } from '@/utils/thoughtOrdering';
import { getFocusModeUrl } from '@/utils/urlUtils';
import { writeFailureTranslationKey } from '@/utils/writeRecovery';
import { getSectionLabel } from '@lib/sections';
import { useTranslation } from '@locales/useTranslation';

import type { OutlinePointMove } from '@/components/sermon/structureWriter';
import type { Sermon, SermonOutline, SermonPoint, SubPoint } from '@/models/models';
import type { SectionKey } from '@/utils/outlineDnd';
import type { OutlineTitleOpening, OutlineTitleVersion } from '@/utils/sermonNoteText';

interface SermonOutlineProps {
  sermon: Sermon;
  thoughtsPerSermonPoint?: Record<string, number>;
  onOutlineUpdate?: (updatedOutline: SermonOutline) => void;
  onOutlinePointDeleted?: (outlinePointId: string) => void;
  onSubPointDeleted?: (outlinePointId: string, subPointId: string) => void;
  isReadOnly?: boolean;
}

// Define valid section types
type SectionType = 'introduction' | 'mainPart' | 'conclusion';
type OutlineSections = Record<SectionType, SermonPoint[]>;
type RestorePointForm = (shown: OutlineSections) => void;

const DISABLED_ACTION_CLASSES = 'opacity-50 cursor-not-allowed';
const COMMON_COLLAPSE_KEY = 'common.collapse';
const COMMON_EXPAND_KEY = 'common.expand';
const SECTION_TO_SERMON_KEY: Record<SectionType, SectionKey> = {
  introduction: 'introduction',
  mainPart: 'main',
  conclusion: 'conclusion',
};

// The sub-point rows stand after the point row's list margin, border and padding: the narrow gap of «inside a point»
// starts where the band does (`OutlineInsideGap`).
const SUB_POINT_LANE_INSET = '(2.5rem + 1px)';
// The shell's sticky bar: the page starts rolling below it.
const SHELL_BAR_HEIGHT = 64;

const mapOutline = (outline?: SermonOutline): Record<SectionType, SermonPoint[]> => ({
  introduction: outline?.introduction ?? [],
  mainPart: outline?.main ?? [],
  conclusion: outline?.conclusion ?? [],
});
const asOutline = (points: Record<SectionType, SermonPoint[]>): SermonOutline => ({
  introduction: points.introduction,
  main: points.mainPart,
  conclusion: points.conclusion,
});

const expandedOutline = (outline?: SermonOutline): Record<SectionType, boolean> => {
  const isMobile = typeof window !== 'undefined' && pageWidth() < 640;
  return {
    introduction: !isMobile && Boolean(outline?.introduction?.length),
    mainPart: !isMobile && Boolean(outline?.main?.length),
    conclusion: !isMobile && Boolean(outline?.conclusion?.length),
  };
};

const CARRIED_POINT_CLASS = 'bg-white dark:bg-gray-800 shadow-lg ring-1 ring-gray-300 dark:ring-gray-600';

/**
 * A section's list of points on the mover: the place a carried point is put into. Draws the gap where the hand has
 * opened it. An empty list gets room while a node is carried — taken back from below, so nothing moves under the hand —
 * until the gap stands in it.
 */
function SectionPointList({ section, points, held, renderPoint }: {
  section: SectionKey;
  points: SermonPoint[];
  held: boolean;
  renderPoint: (point: SermonPoint) => React.ReactNode;
}) {
  const listId = pointListId(section);
  const list = useMoverList(listId, OUTLINE_KINDS, points.map(point => point.id));
  const carried = useMoverCarried();
  const gap = held ? null : list.gap;
  const room = !held && points.length === 0 && carried && isOutlineKind(carried.kind) ? (gap ? 'min-h-8' : 'min-h-8 -mb-8') : '';
  const gapRow = (height: number) => <li role="presentation" className="mb-2"><MoverGap height={height} /></li>;
  // No sibling spacing on the list: each point carries its own `mb-2`, and so does the gap.
  return (
    <ul {...(held ? {} : moverContainerProps(listId, OUTLINE_ACCEPTS))} className={room}>
      {points.map(point => (
        <React.Fragment key={point.id}>
          {gap?.before === point.id && gapRow(gap.height)}
          {renderPoint(point)}
        </React.Fragment>
      ))}
      {gap && gap.before === null && gapRow(gap.height)}
    </ul>
  );
}

const SermonOutline: React.FC<SermonOutlineProps> = (props) => {
  const { user } = useAuth();
  const { sermon } = props;
  const owner = user?.uid === sermon.userId ? user.uid : null;
  return <OutlineTitleDraftScope owner={owner} resource={outlineTitleDraftResource('sermons', sermon.id)}>
    <OutlineTitleDraftNotices />
    <SermonOutlineEditor key={`${sermon.userId}:${sermon.id}`} {...props} />
  </OutlineTitleDraftScope>;
};

type AcceptedOutline = { parent: SermonOutline | null; value: SermonOutline | null };

/** The list and the hand use the same accepted edit until the parent supplies a newer plan. */
const currentOutline = (parent: SermonOutline | null, accepted: AcceptedOutline | null) =>
  accepted?.parent === parent ? accepted.value : parent;

const SermonOutlineEditor: React.FC<SermonOutlineProps> = ({
  sermon,
  thoughtsPerSermonPoint = {},
  onOutlineUpdate,
  onOutlinePointDeleted,
  onSubPointDeleted,
  isReadOnly = false,
}) => {
  const { t } = useTranslation();
  const { confirm, confirmDialog } = useConfirm();
  const writer = useStructureWriter();
  const outlineCapture = useMemo(() => new OutlineCapture(writer, sermon.id, 'preferMine'), [writer, sermon.id]);
  // A lock pins the place (`utils/outlineLocks`): a point whose thoughts are all locked is neither carried nor deleted here.
  const lockedPoints = useMemo(() => lockedOutlinePointIds(sermon.thoughts ?? []), [sermon.thoughts]);
  const parentOutlineRef = useRef<SermonOutline | null>(sermon.outline ?? null);
  useLayoutEffect(() => {
    parentOutlineRef.current = sermon.outline ?? null;
    outlineCapture.observeView(sermon.outline);
  }, [outlineCapture, sermon.outline]);

  // --- All useState hooks at the top ---
  const [error, setError] = useState<FailureWords | null>(null);
  const [sectionPoints, setSectionPoints] = useState(() => mapOutline(sermon.outline));
  const [expandedSections, setExpandedSections] = useState(() => expandedOutline(sermon.outline));
  const [editingPointId, setEditingPointId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string>("");
  const [addingNewToSection, setAddingNewToSection] = useState<SectionType | null>(null);
  const [newPointTexts, setNewPointTexts] = useState<Record<SectionType, string>>({
    introduction: '',
    mainPart: '',
    conclusion: '',
  });
  const [collapsedPoints, setCollapsedPoints] = useState<Record<string, boolean>>({});
  // A point or a sub-point is in the hand: the list stands still under it, whatever the document does meanwhile.
  const heldParent = useRef<SermonOutline | null | undefined>(undefined);
  const [carrying, setCarrying] = useState(false);
  // The list as it stands now, for a change decided after a question (the plan may have moved while it was asked).
  const sectionPointsRef = useRef(sectionPoints);
  sectionPointsRef.current = sectionPoints;
  const activeSubPointDrafts = useRef(new Set<string>());
  const pointFormOpening = useRef(0);
  // The points whose sub-point title is being typed, as state: each new one redraws the rows (its point stays put).
  const [subPointDraftPoints, setSubPointDraftPoints] = useState<ReadonlySet<string>>(() => new Set());
  const hasSubPointDraft = subPointDraftPoints.size > 0;
  const [acceptedOutline, setAcceptedOutline] = useState<AcceptedOutline | null>(null);
  const acceptedRef = useRef(acceptedOutline);
  acceptedRef.current = acceptedOutline;
  const hasPointDraft = editingPointId !== null || addingNewToSection !== null;
  const hasPointDraftRef = useRef(false);
  useLayoutEffect(() => { hasPointDraftRef.current = hasPointDraft; }, [hasPointDraft]);

  const handleSubPointDraftChange = useCallback((pointId: string, active: boolean) => {
    const drafts = activeSubPointDrafts.current;
    if (active) {
      if (!drafts.has(pointId)) pointFormOpening.current += 1;
      drafts.add(pointId);
    } else drafts.delete(pointId);
    setSubPointDraftPoints(new Set(drafts));
  }, []);

  // --- All useRef hooks after useState ---
  const activeTitle = editingPointId && (Object.keys(sectionPoints) as SectionType[]).some(section =>
    expandedSections[section] && sectionPoints[section].some(point => point.id === editingPointId));
  const titleDraft = useOutlineTitleDraft(activeTitle ? editingPointId : null);
  const newTitleDraft = useNewOutlineTitleDraft('point', Boolean(addingNewToSection && expandedSections[addingNewToSection]));
  /**
   * The plan THIS VIEW LOADED WITH — the base its saves merge against.
   *
   * Without it every save replaced the whole field, so a point added on another
   * device disappeared the moment anything was edited here. It must come from the
   * supplied document and never from a read taken just before writing: that would compare
   * the server with itself and agree every time.
   */
  const baseOutlineRef = useRef<SermonOutline | null>(sermon.outline ?? null);
  // A section's fold choice belongs to this view, independently of edits and delivery.
  const chosenSectionsRef = useRef(new Set<SectionType>());
  // Only submitted edits own a generation. An open title protects its own draft separately.
  const saveGenerationRef = useRef(0);
  const settledGenerationRef = useRef(0);
  const acceptedGenerationRef = useRef(0);
  const addInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  /** The list returns to the document's plan: the next edit is made on it, not on an earlier edit the list no longer shows. */
  const showDocumentPlan = useCallback((plan: SermonOutline | null) => {
    setSectionPoints(mapOutline(plan ?? undefined));
    baseOutlineRef.current = plan;
    outlineCapture.startFromDocument();
  }, [outlineCapture]);
  const canRestorePointForm = (opening: number) => pointFormOpening.current === opening
    && activeSubPointDrafts.current.size === 0 && heldParent.current === undefined;
  const captureSubPointAddRecovery = () => {
    const opening = pointFormOpening.current;
    return () => canRestorePointForm(opening) && !hasPointDraftRef.current;
  };

  // --- All useEffect hooks after useState and useRef ---
  // Focus input when starting to add/edit
  useEffect(() => {
    if (addingNewToSection && addInputRef.current) {
      addInputRef.current.focus();
    }
  }, [addingNewToSection]);

  useEffect(() => {
    if (editingPointId && editInputRef.current) {
      editInputRef.current.focus();
    }
  }, [editingPointId]);

  // The parent already selected the readable full document (including IndexedDB
  // and HTTP recovery). Never re-read a fragment through a second transport here.
  // Once this editor has changed, keep its visible list and merge baseline paired;
  // only its own accepted save can advance them. External editors remount this panel.
  // An engine writer lays each change over the document's current copy, so the document
  // stays the only store: follow it whenever no save of this panel is on its way.
  useEffect(() => {
    if (carrying || hasPointDraft || hasSubPointDraft || activeSubPointDrafts.current.size > 0) return;
    if (settledGenerationRef.current !== saveGenerationRef.current) return;
    const parent = sermon.outline ?? null;
    // A locally accepted edit may be visible before its parent catches up. Once the parent
    // has changed, follow that new document rather than reapplying an older accepted copy.
    const visible = currentOutline(parent, acceptedOutline);
    showDocumentPlan(visible);
    if (saveGenerationRef.current === 0) {
      setExpandedSections(previous => {
        const next = expandedOutline(sermon.outline);
        for (const section of chosenSectionsRef.current) next[section] = previous[section];
        return next;
      });
    }
  }, [sermon.outline, acceptedOutline, hasPointDraft, hasSubPointDraft, carrying, showDocumentPlan]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  /*
   * Moves of a point or a sub-point — by hand and by «Переместить…» — go through the plan's one place for them
   * (`useOutlineMoves`), the same as on «Разложить мысли». This list is the board it draws on, and its queue of saves
   * is how they are written: a move is one more edit of this panel, after the edits before it and before the edits
   * after it, merged against the same base — as the library's drop was. The plan shown after a move by hand is the very
   * plan the move left, so the moves know the board is ahead of the saved copy and do not sign the next move with a
   * version that never showed it.
   */
  const handShownOutline = useRef<SermonOutline | null>(null);
  const shownOutline = useMemo<SermonOutline>(() => {
    const hand = handShownOutline.current;
    if (hand && hand.introduction === sectionPoints.introduction && hand.main === sectionPoints.mainPart
      && hand.conclusion === sectionPoints.conclusion) return hand;
    return { introduction: sectionPoints.introduction, main: sectionPoints.mainPart, conclusion: sectionPoints.conclusion };
  }, [sectionPoints]);
  const shownSermon = useMemo(() => ({ ...sermon, outline: shownOutline }), [sermon, shownOutline]);
  const liveSermon = useRef(sermon);
  liveSermon.current = sermon;
  const moves = useOutlineMoves({
    sermonId: sermon.id,
    sermon: shownSermon,
    live: () => {
      const live = liveSermon.current;
      return { ...live, outline: currentOutline(live.outline ?? null, acceptedRef.current) ?? undefined };
    },
    held: () => false,
    isSectionVisible: () => true,
    lockEdits: () => 0,
    liftedFrom: () => heldParent.current,
    placeChanged: () => {
      // An open title keeps its own words while the rows return to the latest accepted order.
      const parent = parentOutlineRef.current;
      showDocumentPlan(currentOutline(parent, acceptedRef.current));
    },
    showHand: (_current, after) => {
      handShownOutline.current = after;
      setSectionPoints(mapOutline(after));
    },
    // The queue of this panel's saves settles the view (`stored` / `failed` in `directlySaveOutlineChanges`).
    settleHand: () => undefined,
    write: change => {
      handShownOutline.current = change.after;
      setSectionPoints(mapOutline(change.after));
      // Ordinary changes of level merge against the panel's base. For a second change made before
      // the first settles, check that its source level actually exists in the queued document.
      const writing = directlySaveOutlineChanges(mapOutline(change.after), undefined, {
        ...(change.kind === 'level' && change.continuesLevel && { projectLive: change.projectLive }),
        ...(change.kind === 'point' && change.pointMove && { pointMove: change.pointMove }),
        ...(change.kind === 'subpoint' && change.subPointMove && { subPointMove: change.subPointMove }),
      });
      return writing ?? Promise.reject(new Error('The plan is read only'));
    },
  });
  const liftCarried = (carried: MoverCarried) => {
    if (!isOutlineKind(carried.kind)) return;
    heldParent.current = parentOutlineRef.current;
    setCarrying(true);
  };
  const endCarried = (carried: MoverCarried) => {
    if (!isOutlineKind(carried.kind)) return;
    heldParent.current = undefined;
    setCarrying(false);
  };

  // Handlers for managing points
  const addPoint = async (section: SectionType) => {
    if (isReadOnly) return;
    const textToSave = normalizeCapitalizedTitle(newPointTexts[section]);
    if (!textToSave) {
      setAddingNewToSection(null); // Close if empty
      return;
    }

    const newPoint = {
      id: newTitleDraft.id() ?? newClientId(),
      text: textToSave,
    };

    // A refused local capture can still be present in the engine's in-memory draft.
    const existingSection = (Object.keys(sectionPoints) as SectionType[])
      .find(key => sectionPoints[key].some(point => point.id === newPoint.id));
    const targetSection = existingSection ?? section;
    const updatedSectionArray = existingSection
      ? sectionPoints[existingSection].map(point => point.id === newPoint.id ? { ...point, text: textToSave } : point)
      : [...sectionPoints[section], newPoint];

    // Create a new object instead of modifying the existing one
    const updatedSectionPoints = {
      ...sectionPoints,
      [targetSection]: updatedSectionArray,
    };

    // Clear input and reset adding state before state update
    setNewPointTexts({
      ...newPointTexts,
      [section]: '',
    });
    setAddingNewToSection(null);

    // Make sure section is expanded when adding a new point
    if (!expandedSections[section]) {
      setExpandedSections({
        ...expandedSections,
        [section]: true,
      });
    }

    if (!writer.storeOutlineAddition) setSectionPoints(updatedSectionPoints);

    const submittedForm = pointFormOpening.current;
    const words = newPointTexts[section];
    newTitleDraft.handoff(directlySaveOutlineChanges(updatedSectionPoints, undefined, undefined, () => {
      if (!canRestorePointForm(submittedForm)) return;
      setAddingNewToSection(section);
      setNewPointTexts(previous => ({ ...previous, [section]: words }));
    }, { section: SECTION_TO_SERMON_KEY[targetSection], point: newPoint }), textToSave);
  };

  // Local ownership begins with the accepted edit; the engine schedules delivery.
  const directlySaveOutlineChanges = (pointsToSave: OutlineSections, titleOpening?: OutlineTitleOpening,
    move?: { pointMove?: OutlinePointMove; subPointMove?: OutlineInputSequence['subPointMove']; projectLive?: OutlineInputSequence['projectLive'] },
    restorePointForm?: RestorePointForm, pointAddition?: OutlineAddition) => {
    if (isReadOnly) return;
    saveGenerationRef.current += 1;
    const generationAtRequest = saveGenerationRef.current;
    const outlineToSave = asOutline(pointsToSave);
    setError(null);
    return outlineCapture.schedule({ outline: outlineToSave, base: baseOutlineRef.current, titleOpening, pointAddition, storeTitleBeforeShowing: Boolean(titleOpening),
      // A move lives in the document only once this device has stored it: refused, no later edit brings it along.
      ...(move && { storeBeforeShowing: true, projectLive: move.projectLive }),
      ...(move?.pointMove && { pointMove: move.pointMove }), ...(move?.subPointMove && { subPointMove: move.subPointMove }), begin: () => ({
      rememberEarlierMove: saved => {
        // A later move can still be refused. Remember the latest stored one without replacing a pending move.
        if (!mountedRef.current || generationAtRequest <= acceptedGenerationRef.current) return;
        acceptedGenerationRef.current = generationAtRequest;
        const accepted = { parent: parentOutlineRef.current, value: saved };
        acceptedRef.current = accepted;
        setAcceptedOutline(accepted);
        if (settledGenerationRef.current === saveGenerationRef.current && heldParent.current === undefined) showDocumentPlan(saved);
      },
      stored: (saved, sameView) => {
        if (!mountedRef.current || generationAtRequest !== saveGenerationRef.current) return;
        const parent = parentOutlineRef.current;
        settledGenerationRef.current = generationAtRequest;
        acceptedGenerationRef.current = generationAtRequest;
        const visible = sameView ? saved : parent;
        setAcceptedOutline({ parent, value: visible });
        // A sub-point title holds its rows still. Show the accepted addition in those rows without
        // replacing an open field with a possibly different copy received by the page.
        if (writer.storeOutlineAddition && pointAddition && 'section' in pointAddition && activeSubPointDrafts.current.size > 0
          && heldParent.current === undefined && visible?.[pointAddition.section]?.some(point => point.id === pointAddition.point.id)) {
          const added = projectOutlineAddition(asOutline(sectionPointsRef.current), baseOutlineRef.current, pointAddition);
          if (added) showDocumentPlan(added);
        }
        if (sameView && !hasPointDraftRef.current && activeSubPointDrafts.current.size === 0) {
          onOutlineUpdate?.(saved);
        }
      },
      failed: err => {
        if (!mountedRef.current || generationAtRequest !== saveGenerationRef.current) return;
        settledGenerationRef.current = generationAtRequest;
        const parent = parentOutlineRef.current;
        const visible = currentOutline(parent, acceptedRef.current);
        setAcceptedOutline({ parent, value: visible });
        if (heldParent.current === undefined) showDocumentPlan(visible);
        if (move) return; // useOutlineMoves owns the notice.
        if (!isOutlineCollisionError(err)) restorePointForm?.(mapOutline(visible ?? undefined));
        console.error('Error saving sermon outline:', err);
        const key = writeFailureTranslationKey(err, 'errors.saveOutlineError');
        setError({ key });
      },
    }) });
  };


  const toggleSection = (section: SectionType) => {
    chosenSectionsRef.current.add(section);
    setExpandedSections(previous => ({
      ...previous,
      [section]: !previous[section],
    }));
  };

  // A click to answer a document question is not a dismissal of the new title in this panel.
  useLayoutEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (addInputRef.current && !addInputRef.current.contains(event.target as Node)) {
        setAddingNewToSection(null);
      }
    }

    // Only add the event listener if we're adding a new point
    if (addingNewToSection && !isReadOnly) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [addingNewToSection, isReadOnly]);

  const handleStartEdit = (point: SermonPoint) => {
    if (isReadOnly) return;
    pointFormOpening.current += 1;
    const title = capitalizeFirstLetter(point.text);
    const opening: OutlineTitleOpening = { target: { kind: 'point', id: point.id }, text: point.text };
    titleDraft.open(opening, title);
    setEditingPointId(point.id);
    setEditingText(title);
    setAddingNewToSection(null); // Ensure add mode is off
  };

  const closeEdit = () => {
    setEditingPointId(null);
    setEditingText("");
  };

  const handleCancelEdit = () => {
    pointFormOpening.current += 1;
    titleDraft.cancel();
    closeEdit();
  };

  const handleSaveEdit = () => {
    if (isReadOnly) return;
    const opening = titleDraft.opening();
    const textToSave = changedCapitalizedTitle(editingText, capitalizeFirstLetter(opening?.text ?? ''));
    if (!editingPointId || !textToSave) {
      handleCancelEdit();
      return;
    }

    const updatedPoints = Object.entries(sectionPoints).reduce((acc, [section, points]) => {
      acc[section as SectionType] = points.map(p =>
        p.id === editingPointId ? { ...p, text: textToSave } : p
      );
      return acc;
    }, {} as Record<SectionType, SermonPoint[]>);

    if (!opening?.version) setSectionPoints(updatedPoints);
    closeEdit();
    const submittedForm = pointFormOpening.current;
    titleDraft.handoff(directlySaveOutlineChanges(updatedPoints, opening, undefined, shown => {
      if (!canRestorePointForm(submittedForm)) return;
      const section = (Object.keys(shown) as SectionType[]).find(key => shown[key].some(point => point.id === editingPointId));
      if (!section) return;
      setEditingPointId(editingPointId);
      setEditingText(editingText);
      setExpandedSections(previous => previous[section] ? previous : { ...previous, [section]: true });
    }));
  };

  const handleDeletePoint = async (pointToDelete: SermonPoint) => {
    if (isReadOnly || lockedPoints.has(pointToDelete.id)) return;
    const confirmed = await confirm({
      title: { key: 'structure.deletePointConfirm', values: { text: pointToDelete.text } },
      confirmText: { key: 'common.delete' },
    });
    // A lock that arrived while the question was open is honoured: the point stays.
    if (confirmed && lockedOutlinePointIds(liveSermon.current.thoughts ?? []).has(pointToDelete.id)) {
      toast.info(t('structure.pointLocked'));
      return;
    }
    if (confirmed) {
      // Read the list as it is now, not as it was when the question opened: a point that arrived meanwhile from
      // another device, or a move that came back, would otherwise be written as removed too.
      const updatedPoints = Object.entries(sectionPointsRef.current).reduce((acc, [section, points]) => {
        acc[section as SectionType] = points.filter(p => p.id !== pointToDelete.id);
        return acc;
      }, {} as Record<SectionType, SermonPoint[]>);

      setSectionPoints(updatedPoints);
      directlySaveOutlineChanges(updatedPoints);
      onOutlinePointDeleted?.(pointToDelete.id);
    }
  };

  const startAdding = (section: SectionType) => {
    pointFormOpening.current += 1;
    newTitleDraft.open();
    setNewPointTexts(previous => ({ ...previous, [section]: '' }));
    setAddingNewToSection(section);
    setEditingPointId(null);
  };

  const handleCancelAdd = (section: SectionType) => {
    pointFormOpening.current += 1;
    newTitleDraft.cancel();
    setAddingNewToSection(null);
    setNewPointTexts({
      ...newPointTexts,
      [section]: '',
    });
  };

  // --- Sub-point operations ---
  const handleAddSubPoint = (outlinePointId: string, text: string, subPointId?: string) => {
    const textToSave = normalizeCapitalizedTitle(text);
    if (isReadOnly || !textToSave) return;
    const point = { id: subPointId ?? newClientId(), text: textToSave };
    const updatedPoints = Object.entries(sectionPoints).reduce((acc, [section, points]) => {
      acc[section as SectionType] = points.map((p) => {
        if (p.id !== outlinePointId) return p;
        const existing = p.subPoints ?? [];
        const maxPos = existing.length > 0 ? Math.max(...existing.map((sp) => sp.position)) : 0;
        const newSp: SubPoint = { ...point, position: maxPos + 1000 };
        return { ...p, subPoints: [...existing, newSp] };
      });
      return acc;
    }, {} as Record<SectionType, SermonPoint[]>);
    if (!writer.storeOutlineAddition) setSectionPoints(updatedPoints);
    return directlySaveOutlineChanges(updatedPoints, undefined, undefined, undefined, { parentId: outlinePointId, point });
  };

  const handleEditSubPoint = (outlinePointId: string, subPointId: string, newText: string, openingText: string, version?: OutlineTitleVersion) => {
    const textToSave = normalizeCapitalizedTitle(newText);
    if (isReadOnly || !textToSave) return;
    const updatedPoints = Object.entries(sectionPoints).reduce((acc, [section, points]) => {
      acc[section as SectionType] = points.map((p) => {
        if (p.id !== outlinePointId || !p.subPoints) return p;
        return { ...p, subPoints: p.subPoints.map((sp) => sp.id === subPointId ? { ...sp, text: textToSave } : sp) };
      });
      return acc;
    }, {} as Record<SectionType, SermonPoint[]>);
    if (!version) setSectionPoints(updatedPoints);
    return directlySaveOutlineChanges(updatedPoints, { target: { kind: 'subpoint', id: subPointId }, text: openingText,
      ...(version && { version }) });
  };

  const handleDeleteSubPoint = (outlinePointId: string, subPointId: string) => {
    if (isReadOnly) return;
    // The sub-point is removed wherever it stands now: it may have been put under another point, or made a point of
    // its own by «Переместить…», while its question was open. Made a point that a lock pins, it stays.
    if (Object.values(sectionPointsRef.current).some(points => points.some(point => point.id === subPointId))
      && lockedOutlinePointIds(liveSermon.current.thoughts ?? []).has(subPointId)) {
      toast.info(t('structure.pointLocked'));
      return;
    }
    const updatedPoints = Object.entries(sectionPointsRef.current).reduce((acc, [section, points]) => {
      acc[section as SectionType] = points.filter(p => p.id !== subPointId).map((p) => {
        if (!p.subPoints?.some(sp => sp.id === subPointId)) return p;
        return { ...p, subPoints: p.subPoints.filter((sp) => sp.id !== subPointId) };
      });
      return acc;
    }, {} as Record<SectionType, SermonPoint[]>);
    setSectionPoints(updatedPoints);
    directlySaveOutlineChanges(updatedPoints);
    onSubPointDeleted?.(outlinePointId, subPointId);
  };


  // Function to get count of thoughts for a point
  const getThoughtCount = (pointId: string) => thoughtsPerSermonPoint[pointId] || 0;

  // Mapping for section titles
  const sectionTitles: Record<SectionType, string> = {
    introduction: getSectionLabel(t, 'introduction'),
    mainPart: getSectionLabel(t, 'mainPart'),
    conclusion: getSectionLabel(t, 'conclusion'),
  };

  const countBadgeBaseClass =
    'inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-xs leading-none align-middle tabular-nums';

  const outlineForCounting: SermonOutline = {
    introduction: sectionPoints.introduction,
    main: sectionPoints.mainPart,
    conclusion: sectionPoints.conclusion,
  };

  // Count every thought in the same section used by the board and export.
  const getTotalThoughtsForSection = (sectionType: SectionType) => {
    return getPreachOrderedThoughtsBySection(
      {
        thoughts: sermon.thoughts ?? [],
        structure: sermon.structure,
        thoughtsBySection: sermon.thoughtsBySection,
        outline: outlineForCounting,
      },
      SECTION_TO_SERMON_KEY[sectionType]
    ).length;
  };

  // Use the new utility to define sectionColors
  const sectionColors: Record<SectionType, ReturnType<typeof getSectionStyling>> = {
    introduction: getSectionStyling('introduction'),
    mainPart: getSectionStyling('mainPart'),
    conclusion: getSectionStyling('conclusion'),
  };

  const renderPointEditMode = () => (
    <div ref={editInputRef} className="flex-grow flex items-center space-x-1">
      <input
        type="text"
        value={editingText}
        onChange={event => {
          titleDraft.change(event.target.value);
          setEditingText(capitalizeFirstLetter(event.target.value));
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') handleSaveEdit(); if (e.key === 'Escape') handleCancelEdit(); }}
        className="flex-grow p-1 text-sm bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded border border-gray-300 dark:border-gray-600 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        placeholder={t('structure.editPointPlaceholder')}
        autoFocus
        disabled={isReadOnly}
      />
      <button aria-label={t('common.save')} onClick={handleSaveEdit} disabled={isReadOnly} className={`p-1 text-green-600 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300 ${isReadOnly ? DISABLED_ACTION_CLASSES : ''}`}>
        <CheckIcon className="h-5 w-5" />
      </button>
      <button aria-label={t('common.cancel')} onClick={handleCancelEdit} disabled={isReadOnly} className={`p-1 text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300 ${isReadOnly ? DISABLED_ACTION_CLASSES : ''}`}>
        <XMarkIcon className="h-5 w-5" />
      </button>
    </div>
  );

  const renderPointViewMode = (point: SermonPoint, addSubPointButton: React.ReactNode = null) => {
    const isCollapsed = collapsedPoints[point.id];
    const collapseLabel = isCollapsed ? t(COMMON_EXPAND_KEY) : t(COMMON_COLLAPSE_KEY);
    const hasSubPoints = (point.subPoints?.length ?? 0) > 0;
    const thoughtCount = getThoughtCount(point.id);
    return (
      <>
        <div className="flex items-center gap-1.5 flex-grow min-w-0 mr-2">
          {hasSubPoints && (
            <button
              onClick={() => setCollapsedPoints(prev => ({ ...prev, [point.id]: !prev[point.id] }))}
              className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-gray-500 dark:text-gray-400 transition-colors flex-shrink-0"
              title={collapseLabel}
              aria-label={collapseLabel}
            >
              <ChevronDownIcon className={`h-4 w-4 transform transition-transform duration-200 ${isCollapsed ? '-rotate-90' : ''}`} />
            </button>
          )}
          <span
            className={`text-sm text-gray-800 dark:text-gray-200 flex-grow truncate ${isReadOnly ? '' : 'cursor-text'}`}
            onDoubleClick={() => handleStartEdit(point)}
          >
            <ScriptureText text={point.text} />
          </span>
        </div>
        <div className={`flex items-center space-x-1 max-lg:opacity-100 max-lg:pointer-events-auto ${planActions.actions}`}>
          {addSubPointButton}
          {/* Another place or another section without carrying: the way to move a point for a keyboard and a screen reader. */}
          {/* Not while a title of its sub-point is typed: carried to another section, the open field would be drawn anew. */}
          {!isReadOnly && !lockedPoints.has(point.id) && (
            <button aria-label={t('structure.movePoint')} title={t('structure.movePoint')} onClick={() => moves.openMovePoint(point.id)}
              disabled={subPointDraftPoints.has(point.id)}
              className={`p-1 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 ${subPointDraftPoints.has(point.id) ? DISABLED_ACTION_CLASSES : ''}`}>
              <ArrowsUpDownIcon className="h-4 w-4" />
            </button>
          )}
          <button aria-label={t('common.edit')} onClick={() => handleStartEdit(point)} disabled={isReadOnly} className={`p-1 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 ${isReadOnly ? DISABLED_ACTION_CLASSES : ''}`}>
            <PencilIcon className="h-4 w-4" />
          </button>
          <button aria-label={t('common.delete')} onClick={() => handleDeletePoint(point)} disabled={isReadOnly || lockedPoints.has(point.id)}
            title={lockedPoints.has(point.id) ? t('structure.pointLocked') : undefined}
            className={`p-1 text-gray-500 hover:text-red-600 dark:text-gray-400 dark:hover:text-red-400 ${isReadOnly || lockedPoints.has(point.id) ? DISABLED_ACTION_CLASSES : ''}`}>
            <TrashIcon className="h-4 w-4" />
          </button>
        </div>
        {thoughtCount > 0 && (
          <span className={`${countBadgeBaseClass} ml-2 bg-gray-200 text-gray-500 dark:bg-gray-600 dark:text-gray-400`}>
            {thoughtCount}
          </span>
        )}
      </>
    );
  };

  // Render each section
  const renderSection = (sectionType: SectionType) => {
    const points = sectionPoints[sectionType] || [];
    const isExpanded = expandedSections[sectionType];
    const colors = sectionColors[sectionType];
    const totalThoughts = getTotalThoughtsForSection(sectionType);
    // While the form of a new point is open in a section, its points stay put and the section takes no point.
    const sectionHeld = isReadOnly || addingNewToSection === sectionType;

    return (
      <div key={sectionType} data-testid={`outline-section-${sectionType}`} className={`mb-4 bg-white dark:bg-gray-800 rounded-lg shadow-sm border ${colors.border}`}>
        {/* Section Header */}
        <div
          className={`flex justify-between items-center w-full p-3 text-left font-semibold text-gray-700 dark:text-gray-200 ${colors.headerBg} rounded-t-lg ${!isExpanded ? 'rounded-b-lg' : ''} ${colors.headerHover}`}
        >
          {/* Toggle (title + counters) */}
          <button
            onClick={() => toggleSection(sectionType)}
            className="flex items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded"
          >
            <span>{sectionTitles[sectionType]}</span>
            <span className={`ml-2 ${countBadgeBaseClass} ${colors.badge}`}>
              {totalThoughts} {t('structure.entries', { count: totalThoughts })}
            </span>
          </button>

          {/* Actions: Focus mode link (same icon as ThoughtsBySection columns) */}
          <div className="flex items-center gap-2">
            <Link
              href={getFocusModeUrl(sectionType === 'mainPart' ? 'main' : sectionType, sermon.id)}
              title={t('structure.focusMode')}
              aria-label={t('structure.focusMode')}
              className="p-1 bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/20 rounded-full transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-gray-700 dark:text-gray-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
              </svg>
            </Link>
            <button
              type="button"
              onClick={() => toggleSection(sectionType)}
              aria-label={isExpanded ? t(COMMON_COLLAPSE_KEY) : t(COMMON_EXPAND_KEY)}
              className="p-1 bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/20 rounded-full transition-colors text-gray-500 hover:text-gray-700 dark:text-gray-300 dark:hover:text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              <ChevronDownIcon className={`h-5 w-5 transform transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {/* Section Content (Collapsible) */}
        {isExpanded && (
          <div className="p-4 border-t border-gray-200 dark:border-gray-700">
            <SectionPointList section={SECTION_TO_SERMON_KEY[sectionType]} points={points} held={sectionHeld}
              renderPoint={(point) => {
                // The hand that types is not the hand that carries: a point whose title or a sub-point's title is being
                // typed stays put (carried to another section, its row would be drawn anew and the open field lost).
                const staysPut = sectionHeld || lockedPoints.has(point.id) || editingPointId === point.id
                  || subPointDraftPoints.has(point.id);
                const closed = editingPointId === point.id || Boolean(collapsedPoints[point.id]);
                return (
                  // The row is a card of the section's list (lifted by its grip) and the place its sub-points are put
                  // into: a hand more than 56 px right of its left edge puts a carried point inside it, as on «Разложить мысли».
                  <MoverGripItem as="li" id={point.id} kind={POINT_KIND} disabled={staysPut}
                    {...moverContainerProps(subPointListId(point.id), sectionHeld || closed ? '' : OUTLINE_ACCEPTS, 'list', OUTLINE_RIGHT_BAND)}
                    data-mover-copy-class={CARRIED_POINT_CLASS}
                    className="group mb-2 rounded">
                    {(gripProps) => (
                      <SubPointList
                        subPoints={point.subPoints ?? []}
                        outlinePointId={point.id}
                        isPointLocked={isReadOnly}
                        keepOpenOnLock
                        onAdd={handleAddSubPoint}
                        captureAddRecovery={writer.storeOutlineAddition ? captureSubPointAddRecovery : undefined}
                        onEdit={handleEditSubPoint}
                        onTitleDraftChange={handleSubPointDraftChange}
                        onDelete={handleDeleteSubPoint}
                        carry={{ outline: shownOutline, inPointRow: true, held: staysPut, laneInset: SUB_POINT_LANE_INSET }}
                        onMove={isReadOnly || lockedPoints.has(point.id) ? undefined : moves.openMoveSubPoint}
                        getAffectedThoughtCount={(spId) => sermon.thoughts.filter((th) => th.subPointId === spId).length}
                        t={t}
                        hideList={closed}
                        renderHeader={(addSubPointButton) => (
                          <div className={`flex items-center group p-2 rounded ${planActions.row} hover:bg-gray-50 dark:hover:bg-gray-700`}>
                            {/* The grip: the one part of the row that lifts it */}
                            <div
                              {...(gripProps ?? {})}
                              data-testid={`point-grip-${point.id}`}
                              title={lockedPoints.has(point.id) ? t('structure.pointLocked') : gripProps ? t('common.dragToReorder', { defaultValue: 'Drag to reorder' }) : undefined}
                              className={`mr-2 text-gray-400 dark:text-gray-500 ${gripProps
                                ? 'cursor-grab hover:text-gray-600 dark:hover:text-gray-300'
                                : 'cursor-not-allowed opacity-50'
                                }`}
                            >
                              <Bars3Icon className="h-5 w-5" />
                            </div>
                            {editingPointId === point.id ? renderPointEditMode() : renderPointViewMode(point, addSubPointButton)}
                          </div>
                        )}
                      />
                    )}
                  </MoverGripItem>
                );
              }} />

            {/* Add New Point Section */}
            <div className="mt-4 pt-3 border-t border-gray-100 dark:border-gray-700">
              {addingNewToSection === sectionType ? (
                <div ref={addInputRef} className="flex items-center space-x-1">
                  <input
                    type="text"
                    value={newPointTexts[sectionType]}
                    onChange={event => {
                      const typed = event.target.value;
                      newTitleDraft.change(typed);
                      setNewPointTexts(previous => ({ ...previous, [sectionType]: capitalizeFirstLetter(typed) }));
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter') addPoint(sectionType); if (e.key === 'Escape') handleCancelAdd(sectionType); }}
                    placeholder={t('structure.addPointPlaceholder')}
                    className="flex-grow p-1 text-sm bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded border border-gray-300 dark:border-gray-600 focus:outline-none focus:ring-1 focus:ring-indigo-500 placeholder-gray-500 dark:placeholder-gray-400"
                    autoFocus
                    disabled={isReadOnly}
                  />
                  <button
                    aria-label={t('common.save')}
                    onClick={() => addPoint(sectionType)}
                    disabled={isReadOnly}
                    className={`p-1 text-green-600 hover:text-green-800 dark:text-green-400 dark:hover:text-green-300 ${isReadOnly ? DISABLED_ACTION_CLASSES : ''}`}
                  >
                    <CheckIcon className="h-5 w-5" />
                  </button>
                  <button
                    aria-label={t('common.cancel')}
                    onClick={() => handleCancelAdd(sectionType)}
                    disabled={isReadOnly}
                    className={`p-1 text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300 ${isReadOnly ? DISABLED_ACTION_CLASSES : ''}`}
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => startAdding(sectionType)}
                  aria-label={t('structure.addPointButton')}
                  className={`flex items-center justify-center w-full p-2 text-sm text-gray-500 dark:text-gray-400 rounded border border-dashed border-gray-300 dark:border-gray-600 transition-colors ${isReadOnly
                    ? DISABLED_ACTION_CLASSES
                    : 'hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:border-indigo-400 dark:hover:border-indigo-500'
                    }`}
                  disabled={isReadOnly}
                >
                  <PlusIcon className="h-4 w-4 mr-1" />
                  {t('structure.addPointButton')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <MoverBoard onPlace={moves.placeCarriedNode} onLift={liftCarried} onEnd={endCarried}
      requireGapFor={OUTLINE_KINDS} heldKinds={isReadOnly ? OUTLINE_KINDS : undefined} topInset={SHELL_BAR_HEIGHT}>
      <div className="mt-4">
        {error && <p role="alert" className="mb-2 text-sm text-red-600 dark:text-red-400">{sayFailure(error, t)}</p>}
        {renderSection('introduction')}
        {renderSection('mainPart')}
        {renderSection('conclusion')}
      </div>
      {confirmDialog}
      {moves.dialogs}
    </MoverBoard>
  );
};

export default SermonOutline;
