import type { PlanData } from "../../../utils/wordExport";
import type { ThoughtRecordings } from '@/hooks/useThoughtRecordings';
import type { Item, SermonOutline, SermonPoint } from "@/models/models";
import type React from "react";



export type Translate = (key: string, options?: Record<string, unknown>) => string;

export type ColumnSectionId = "introduction" | "main" | "conclusion";
export type SectionType = "introduction" | "mainPart" | "conclusion";
export type HighlightType = "assigned" | "moved";
export type HighlightedItems = Record<string, { type: HighlightType }>;

export type PlaceholderColors = {
  border: string;
  bg: string;
  header: string;
  headerText: string;
};

export type AddOutlinePoint = (sectionId: string, index: number, text: string, pointId?: string) => Promise<SermonOutline | null | void>;

export interface ColumnProps {
  id: string;
  title: string;
  items: Item[];
  headerColor?: string;
  onEdit?: (item: Item) => void;
  outlinePoints?: SermonPoint[];
  showFocusButton?: boolean;
  isFocusMode?: boolean;
  onToggleFocusMode?: (columnId: string) => void;
  onAiSort?: () => void;
  onAiSortPoint?: (outlinePointId: string) => void;
  isLoading?: boolean;
  sortingOutlinePointId?: string | null;
  className?: string;
  getExportContent?: (
    format: "plain" | "markdown",
    options?: { includeTags?: boolean }
  ) => Promise<string>;
  sermonId?: string;
  onAddThought?: (sectionId: string, outlinePointId?: string) => void;
  onOutlineUpdate?: (updatedOutline: SermonOutline) => void;
  onOutlinePointDeleted?: (pointId: string, columnId: string) => void;
  /** Opens «Переместить…» for a point; the page owns the window and the write, because a move may leave this column. */
  onMovePoint?: (pointId: string) => void;
  onPointRecordingChange?: (pointId: string, busy: boolean) => void;
  onPointRecordingFailure?: (pointId: string) => void;
  /** Opens «Переместить…» for a sub-point, on the page for the same reason. */
  onMoveSubPoint?: (subPointId: string) => void;
  /** The points and sub-points that have plan text written under them: a removal says that the text leaves too. */
  writtenPlanNodeIds?: ReadonlySet<string>;
  onSubPointDeleted?: (outlinePointId: string, subPointId: string, columnId: string) => void;
  onAddOutlinePoint?: AddOutlinePoint;
  thoughtsPerSermonPoint?: Record<string, number>;
  isDiffModeActive?: boolean;
  isApplyingSort?: boolean;
  highlightedItems?: HighlightedItems;
  onKeepItem?: (itemId: string, columnId: string) => void;
  onRevertItem?: (itemId: string, columnId: string) => void;
  onKeepAll?: (columnId: string) => void;
  onRevertAll?: (columnId: string) => void;
  onMoveToAmbiguous?: (itemId: string, fromContainerId: string) => void;
  /** The sermon's line of dictated thoughts; absent, the board has no microphones. */
  voice?: ThoughtRecordings;
  onTogglePointLock?: (outlinePointId: string, isLocked: boolean) => Promise<void> | void;
  onToggleThoughtLock?: (thoughtId: string, isLocked: boolean) => Promise<void> | void;
  onToggleReviewed?: (outlinePointId: string, isReviewed: boolean) => Promise<void> | void;
  onSwitchPage?: (sectionId?: string) => void;
  onNavigateToSection?: (sectionId: ColumnSectionId) => void;
  planData?: PlanData;
  /** Whether THIS section has a plan written; `planData` answers for the whole sermon. */
  hasPlan?: boolean;
}

export interface OpenPointEditorArgs {
  point: SermonPoint;
  isLocked?: boolean;
  isFocusMode?: boolean;
  setLocalEditText: (text: string) => void;
  setIsEditingLocally: React.Dispatch<React.SetStateAction<boolean>>;
  onEditPoint?: (point: SermonPoint) => void;
}

/** One thought card contract shared by assigned, subpoint and unassigned lanes. */
export type ThoughtItemRenderer = (item: Item, subPointText?: string | null) => React.ReactNode;
