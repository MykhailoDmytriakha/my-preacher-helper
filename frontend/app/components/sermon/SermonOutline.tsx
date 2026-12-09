import { DragDropContext, Draggable, DraggableProvided, DraggableStateSnapshot, DropResult, Droppable, DroppableProvided } from '@hello-pangea/dnd';
import { ChevronDownIcon, PlusIcon } from '@heroicons/react/20/solid';
import { Bars3Icon, CheckIcon, PencilIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { SubPointList } from '@/components/column/SubPointList';
import { OutlineTitleDraftNotices, outlineTitleDraftResource, OutlineTitleDraftScope, useNewOutlineTitleDraft, useOutlineTitleDraft } from '@/components/plan-editor/OutlineTitleDrafts';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import planActions from '@/components/ui/HoverActions.module.css';
import { useConfirm } from '@/hooks/useConfirm';
import { usePangeaAnnouncements } from '@/hooks/useDragAnnouncements';
import { useAuth } from '@/providers/AuthProvider';
import { isOutlineCollisionError } from '@/services/sermons.client';
import { sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import { newClientId } from '@/utils/clientId';
import { OutlineCapture } from '@/utils/outlineCapture';
import { hasOutlinePointOrder, outlinePointOrder, projectOutlinePoint } from '@/utils/outlineDnd';
import { lockedOutlinePointIds } from '@/utils/outlineLocks';
import { sortSubPointsByPosition } from '@/utils/subPoints';
import { capitalizeFirstLetter, changedCapitalizedTitle, normalizeCapitalizedTitle } from '@/utils/textNormalization';
import { NEUTRAL_CAPTION, getSectionStyling } from '@/utils/themeColors';
import { getPreachOrderedThoughtsBySection } from '@/utils/thoughtOrdering';
import { getFocusModeUrl } from '@/utils/urlUtils';
import { writeFailureTranslationKey } from '@/utils/writeRecovery';
import { getSectionLabel } from '@lib/sections';
import { useTranslation } from '@locales/useTranslation';

import type { OutlinePlacementVersion, OutlinePointMove } from '@/components/sermon/structureWriter';
import type { Sermon, SermonOutline, SermonPoint, SubPoint } from '@/models/models';
import type { OutlineAddition } from '@/utils/outlineAddition';
import type { OutlineTitleOpening, OutlineTitleVersion } from '@/utils/sermonNoteText';
import type { BeforeCapture } from '@hello-pangea/dnd';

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
const SECTION_TO_SERMON_KEY: Record<SectionType, 'introduction' | 'main' | 'conclusion'> = {
  introduction: 'introduction',
  mainPart: 'main',
  conclusion: 'conclusion',
};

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
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
  return {
    introduction: !isMobile && Boolean(outline?.introduction?.length),
    mainPart: !isMobile && Boolean(outline?.main?.length),
    conclusion: !isMobile && Boolean(outline?.conclusion?.length),
  };
};

const SermonOutline: React.FC<SermonOutlineProps> = (props) => {
  const { user } = useAuth();
  const { sermon } = props;
  const owner = user?.uid === sermon.userId ? user.uid : null;
  return <OutlineTitleDraftScope owner={owner} resource={outlineTitleDraftResource('sermons', sermon.id)}>
    <OutlineTitleDraftNotices />
    <SermonOutlineEditor key={`${sermon.userId}:${sermon.id}`} {...props} />
  </OutlineTitleDraftScope>;
};

const SermonOutlineEditor: React.FC<SermonOutlineProps> = ({
  sermon,
  thoughtsPerSermonPoint = {},
  onOutlineUpdate,
  onOutlinePointDeleted,
  onSubPointDeleted,
  isReadOnly = false,
}) => {
  const { t } = useTranslation();
  // The drag hint and announcements in the interface language (BUG-20261006-library-screen-reader-words-english).
  // A point moved to another section is said with that section's name, as the library's own sentence did.
  const sectionListName = React.useCallback((droppableId: string) => (
    droppableId === 'introduction' || droppableId === 'mainPart' || droppableId === 'conclusion' ? getSectionLabel(t, droppableId) : undefined
  ), [t]);
  const dragWords = usePangeaAnnouncements(sectionListName);
  const { confirm, confirmDialog } = useConfirm();
  const writer = useStructureWriter();
  const outlineCapture = useMemo(() => new OutlineCapture(writer, sermon.id, 'preferMine'), [writer, sermon.id]);
  const placementVersion = useRef(writer.outlinePlacementVersion?.());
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
  const [carryingPoint, setCarryingPoint] = useState(false);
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
  const activeSubPointDrafts = useRef(new Set<string>());
  const pointFormOpening = useRef(0);
  const [hasSubPointDraft, setHasSubPointDraft] = useState(false);
  const [acceptedOutline, setAcceptedOutline] = useState<{
    parent: SermonOutline | null;
    value: SermonOutline | null;
  } | null>(null);
  const hasPointDraft = editingPointId !== null || addingNewToSection !== null;
  const hasPointDraftRef = useRef(false);
  useLayoutEffect(() => { hasPointDraftRef.current = hasPointDraft; }, [hasPointDraft]);

  const handleSubPointDraftChange = useCallback((pointId: string, active: boolean) => {
    const drafts = activeSubPointDrafts.current;
    if (active) {
      if (!drafts.has(pointId)) pointFormOpening.current += 1;
      drafts.add(pointId);
    } else drafts.delete(pointId);
    setHasSubPointDraft(drafts.size > 0);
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
  const heldPoint = useRef<{ id: string; opening: SermonOutline; parent: SermonOutline | null; version?: OutlinePlacementVersion } | null>(null);
  // A section's fold choice belongs to this view, independently of edits and delivery.
  const chosenSectionsRef = useRef(new Set<SectionType>());
  // Only submitted edits own a generation. An open title protects its own draft separately.
  const saveGenerationRef = useRef(0);
  const settledGenerationRef = useRef(0);
  const addInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const canRestorePointForm = (opening: number) => pointFormOpening.current === opening
    && activeSubPointDrafts.current.size === 0 && !heldPoint.current;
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
    if (heldPoint.current || hasPointDraft || hasSubPointDraft || activeSubPointDrafts.current.size > 0) return;
    if (settledGenerationRef.current !== saveGenerationRef.current) return;
    const parent = sermon.outline ?? null;
    // A locally accepted edit may be visible before its parent catches up. Once the parent
    // has changed, follow that new document rather than reapplying an older accepted copy.
    const visible = acceptedOutline?.parent === parent ? acceptedOutline.value : parent;
    setSectionPoints(mapOutline(visible ?? undefined));
    baseOutlineRef.current = visible;
    placementVersion.current = writer.outlinePlacementVersion?.();
    if (saveGenerationRef.current === 0) {
      setExpandedSections(previous => {
        const next = expandedOutline(sermon.outline);
        for (const section of chosenSectionsRef.current) next[section] = previous[section];
        return next;
      });
    }
  }, [sermon.outline, acceptedOutline, carryingPoint, hasPointDraft, hasSubPointDraft, writer]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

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
  const directlySaveOutlineChanges = (pointsToSave: OutlineSections, pointMove?: OutlinePointMove,
    titleOpening?: OutlineTitleOpening, restorePointForm?: RestorePointForm, pointAddition?: OutlineAddition) => {
    if (isReadOnly) return;
    saveGenerationRef.current += 1;
    const generationAtRequest = saveGenerationRef.current;
    const outlineToSave = asOutline(pointsToSave);
    setError(null);
    return outlineCapture.schedule({ outline: outlineToSave, base: baseOutlineRef.current, pointMove, pointAddition, titleOpening,
      storeTitleBeforeShowing: Boolean(titleOpening), begin: () => ({
      stored: (saved, sameView) => {
        if (!mountedRef.current || generationAtRequest !== saveGenerationRef.current) return;
        const parent = parentOutlineRef.current;
        settledGenerationRef.current = generationAtRequest;
        setAcceptedOutline({ parent, value: sameView ? saved : parent });
        if (sameView && !hasPointDraftRef.current && activeSubPointDrafts.current.size === 0) {
          onOutlineUpdate?.(saved);
        }
      },
      failed: err => {
        if (!mountedRef.current || generationAtRequest !== saveGenerationRef.current) return;
        settledGenerationRef.current = generationAtRequest;
        const parent = parentOutlineRef.current;
        const visible = acceptedOutline?.parent === parent ? acceptedOutline.value : parent;
        const shown = mapOutline(visible ?? undefined);
        setAcceptedOutline({ parent, value: visible });
        if (!heldPoint.current) {
          setSectionPoints(shown);
          baseOutlineRef.current = visible;
        }
        if (!isOutlineCollisionError(err)) restorePointForm?.(shown);
        console.error('Error saving sermon outline:', err);
        const placeChanged = pointMove && (err as { code?: unknown } | null)?.code === 'decision-changed';
        const key = placeChanged ? 'structure.movePointPlaceChanged' : writeFailureTranslationKey(err, 'errors.saveOutlineError');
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

  // Handle outside clicks to close the add point form
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (addInputRef.current && !addInputRef.current.contains(event.target as Node)) {
        setAddingNewToSection(null);
      }
    }

    // Only add the event listener if we're adding a new point
    if (addingNewToSection) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [addingNewToSection]);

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
    titleDraft.handoff(directlySaveOutlineChanges(updatedPoints, undefined, opening, shown => {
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
    if (confirmed) {
      const updatedPoints = Object.entries(sectionPoints).reduce((acc, [section, points]) => {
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

  const capturePointDrag = ({ draggableId }: BeforeCapture) => {
    // The library measures numeric slots once. Keep that displayed order until it releases the point.
    heldPoint.current = { id: draggableId, opening: asOutline(sectionPoints),
      parent: parentOutlineRef.current, version: placementVersion.current };
    setCarryingPoint(true);
  };

  const onDragEnd = ({ draggableId, destination }: DropResult) => {
    const held = heldPoint.current;
    heldPoint.current = null;
    setCarryingPoint(false);
    if (!destination || isReadOnly || lockedPoints.has(draggableId) || (held && held.id !== draggableId)) return;
    if (!Object.hasOwn(SECTION_TO_SERMON_KEY, destination.droppableId)) return;
    const before = held?.opening ?? asOutline(sectionPoints);
    const section = SECTION_TO_SERMON_KEY[destination.droppableId as SectionType];
    const siblings = before[section].filter(point => point.id !== draggableId);
    const index = destination.index;
    if (!Number.isInteger(index) || index < 0 || index > siblings.length) return;
    const gap = {
      section, previous: siblings[index - 1]?.id ?? null, next: siblings[index]?.id ?? null,
    };
    const positioned = projectOutlinePoint(before, draggableId, gap);
    if (!positioned || positioned === before) return;
    const version = held ? held.version : placementVersion.current;
    const latest = parentOutlineRef.current;
    const heldParent = held?.parent;
    // A gap created by a pending local move may be absent from both parent snapshots.
    const gapClosed = heldParent && latest !== heldParent && !hasOutlinePointOrder(latest, outlinePointOrder(heldParent))
      && projectOutlinePoint(heldParent, draggableId, gap) && (!latest || !projectOutlinePoint(latest, draggableId, gap));
    if (gapClosed || (!version && !hasOutlinePointOrder(latest, outlinePointOrder(before)))) {
      setError({ key: 'structure.movePointPlaceChanged' });
      return;
    }
    const updated = mapOutline(positioned);
    setSectionPoints(updated);
    directlySaveOutlineChanges(updated, version ? { pointId: draggableId, before, version } : undefined);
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
    return directlySaveOutlineChanges(updatedPoints, undefined, { target: { kind: 'subpoint', id: subPointId }, text: openingText,
      ...(version && { version }) });
  };

  const handleDeleteSubPoint = (outlinePointId: string, subPointId: string) => {
    if (isReadOnly) return;
    const updatedPoints = Object.entries(sectionPoints).reduce((acc, [section, points]) => {
      acc[section as SectionType] = points.map((p) => {
        if (p.id !== outlinePointId || !p.subPoints) return p;
        return { ...p, subPoints: p.subPoints.filter((sp) => sp.id !== subPointId) };
      });
      return acc;
    }, {} as Record<SectionType, SermonPoint[]>);
    setSectionPoints(updatedPoints);
    directlySaveOutlineChanges(updatedPoints);
    onSubPointDeleted?.(outlinePointId, subPointId);
  };

  const handleReorderSubPoints = (outlinePointId: string, sourceIndex: number, destinationIndex: number) => {
    if (isReadOnly || sourceIndex === destinationIndex) return;
    const updatedPoints = Object.entries(sectionPoints).reduce((acc, [section, points]) => {
      acc[section as SectionType] = points.map((p) => {
        if (p.id !== outlinePointId || !p.subPoints) return p;
        const reordered = sortSubPointsByPosition(p.subPoints);
        const [removed] = reordered.splice(sourceIndex, 1);
        reordered.splice(destinationIndex, 0, removed);
        return { ...p, subPoints: reordered.map((sp, idx) => ({ ...sp, position: (idx + 1) * 1000 })) };
      });
      return acc;
    }, {} as Record<SectionType, SermonPoint[]>);
    setSectionPoints(updatedPoints);
    directlySaveOutlineChanges(updatedPoints);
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
            <Droppable
              droppableId={sectionType}
              key={sectionType}
              renderClone={(providedDraggable, _snapshot, rubric) => {
                const point = points.find(item => item.id === rubric.draggableId);
                if (!point) return <li ref={providedDraggable.innerRef} {...providedDraggable.draggableProps} aria-hidden="true" />;
                const sortedSubs = sortSubPointsByPosition(point.subPoints);
                return (
                  <li
                    ref={providedDraggable.innerRef}
                    {...providedDraggable.draggableProps}
                    {...providedDraggable.dragHandleProps}
                    className="rounded bg-white dark:bg-gray-800 shadow-lg ring-1 ring-gray-300 dark:ring-gray-600"
                    style={providedDraggable.draggableProps.style}
                  >
                    <div className="flex items-center p-2">
                      <div className="cursor-grab mr-2 text-gray-400">
                        <Bars3Icon className="h-5 w-5" />
                      </div>
                      <span className="text-sm text-gray-800 dark:text-gray-200 flex-grow mr-2">{point.text}</span>
                      {getThoughtCount(point.id) > 0 && (
                        <span className={`${countBadgeBaseClass} mr-2 bg-gray-200 text-gray-500 dark:bg-gray-600 dark:text-gray-400`}>
                          {getThoughtCount(point.id)}
                        </span>
                      )}
                    </div>
                    {sortedSubs.length > 0 && (
                      <div className="ml-9 mb-2 border-l border-gray-200 dark:border-gray-600 pl-3 space-y-0.5">
                        {sortedSubs.map(sp => (
                          <div key={sp.id} className={`flex items-center gap-1.5 text-xs ${NEUTRAL_CAPTION}`}>
                            <span className="w-1 h-1 rounded-full bg-gray-300 dark:bg-gray-500" />
                            {sp.text}
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                );
              }}
            >
              {(provided: DroppableProvided) => (
                // No sibling spacing on the list: the drag placeholder copies the margins of the slot it
                // was lifted from, and the drop lands off by the gap. Each point carries its own `mb-2`.
                <ul {...provided.droppableProps} ref={provided.innerRef}>
                  {points.map((point, index) => (
                    <Draggable key={point.id} draggableId={point.id} index={index} isDragDisabled={isReadOnly || lockedPoints.has(point.id)}>
                      {(providedDraggable: DraggableProvided, snapshot: DraggableStateSnapshot) => (
                        <li
                          ref={providedDraggable.innerRef}
                          {...providedDraggable.draggableProps}
                          className={`group mb-2 rounded transition-colors ${snapshot.isDragging ? 'opacity-50' : ''}`}
                          style={providedDraggable.draggableProps.style}
                        >
                          <SubPointList
                            subPoints={point.subPoints ?? []}
                            outlinePointId={point.id}
                            isPointLocked={isReadOnly}
                            onAdd={handleAddSubPoint}
                            captureAddRecovery={writer.storeOutlineAddition ? captureSubPointAddRecovery : undefined}
                            onEdit={handleEditSubPoint}
                            onTitleDraftChange={handleSubPointDraftChange}
                            onDelete={handleDeleteSubPoint}
                            onReorder={handleReorderSubPoints}
                            getAffectedThoughtCount={(spId) => sermon.thoughts.filter((th) => th.subPointId === spId).length}
                            t={t}
                            hideList={editingPointId === point.id || Boolean(collapsedPoints[point.id])}
                            renderHeader={(addSubPointButton) => (
                              <div className={`flex items-center group p-2 rounded ${planActions.row} ${!snapshot.isDragging ? 'hover:bg-gray-50 dark:hover:bg-gray-700' : ''}`}>
                                {/* Drag Handle */}
                                <div
                                  {...providedDraggable.dragHandleProps}
                                  title={lockedPoints.has(point.id) ? t('structure.pointLocked') : undefined}
                                  className={`mr-2 text-gray-400 dark:text-gray-500 ${isReadOnly || lockedPoints.has(point.id)
                                    ? 'cursor-not-allowed opacity-50'
                                    : 'cursor-grab hover:text-gray-600 dark:hover:text-gray-300'
                                    }`}
                                >
                                  <Bars3Icon className="h-5 w-5" />
                                </div>
                                {editingPointId === point.id ? renderPointEditMode() : renderPointViewMode(point, addSubPointButton)}
                              </div>
                            )}
                          />
                        </li>
                      )}
                    </Draggable>
                  ))}
                  {provided.placeholder}
                </ul>
              )}
            </Droppable>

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
    <DragDropContext dragHandleUsageInstructions={dragWords.dragHandleUsageInstructions} onBeforeCapture={capturePointDrag}
      onDragStart={dragWords.announceStart} onDragUpdate={dragWords.announceUpdate}
      onDragEnd={(result, provided) => { dragWords.announceEnd(result, provided); onDragEnd(result); }}>
      <div className="mt-4">
        {error && <p role="alert" className="mb-2 text-sm text-red-600 dark:text-red-400">{sayFailure(error, t)}</p>}
        {renderSection('introduction')}
        {renderSection('mainPart')}
        {renderSection('conclusion')}
      </div>
      {confirmDialog}
    </DragDropContext>
  );
};

export default SermonOutline;
