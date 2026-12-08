import React from "react";

import { withGap } from "@/components/column/ThoughtLanes";
import SortableItem from "@/components/SortableItem";
import { Item } from "@/models/models";
import { moverContainerProps } from "@/mover/react";
import { structureBodyPaddingClass, structureThoughtGridClass } from "@/utils/structureBoardLayout";
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { THOUGHT_KIND, thoughtLaneId, useThoughtLane } from "../thoughtMover";

/** The section's one lane: a thought put here belongs to no section and no point. */
const AMBIGUOUS_LANE_ID = thoughtLaneId({ section: 'ambiguous', pointId: null, subPointId: null });

/** The invitation of an empty section; the open gap takes its place while a thought is carried over it. */
const EmptyLaneInvitation: React.FC<{ container: string }> = ({ container }) => {
  const { t } = useTranslation();
  return (
    <div
      data-container={container}
      style={{ minHeight: "80px" }}
      className={`p-4 text-center ${NEUTRAL_CAPTION} border-dashed border-2 col-span-full rounded transition-all border-gray-300 dark:border-gray-600`}
    >
      {t('structure.dropToAmbiguous', { defaultValue: 'Drop thoughts here to mark as unclear' })}
    </div>
  );
};

/** The invitation at the end of a section that has thoughts: the hand finds the lane by it. */
const TrailingInvitation: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div className={`p-3 text-center ${NEUTRAL_CAPTION} border-dashed border-2 rounded transition-all border-gray-300 dark:border-gray-600`}>
      {t('structure.dropToAmbiguous')}
    </div>
  );
};

interface AmbiguousSectionProps {
  items: Item[] | null | undefined;
  isVisible: boolean;
  onToggleVisibility: () => void;
  onEdit: (item: Item) => void;
  onDelete: (itemId: string, containerId: string) => void;
  deletingItemId: string | null;
  focusedColumn: string | null;
  columnTitle: string;
}

export const AmbiguousSection: React.FC<AmbiguousSectionProps> = ({
  items,
  isVisible,
  onToggleVisibility,
  onEdit,
  onDelete,
  deletingItemId,
  focusedColumn,
  columnTitle,
}) => {
  const { t } = useTranslation();
  // Handle null/undefined items
  const safeItems = (items || []).map((item, index) => {
    const itemId = typeof item.id === 'string' ? item.id : `ambiguous-${index}`;
    return item.id === itemId ? item : { ...item, id: itemId };
  });
  const itemCount = safeItems.length;
  const { gap, empty } = useThoughtLane(AMBIGUOUS_LANE_ID, safeItems.map(item => item.id));

  // Only show ambiguous section if not in focus mode or if it has content
  if (focusedColumn && itemCount === 0) {
    return null;
  }

  return (
    <div className="mt-8">
      <div
        className={`bg-white dark:bg-gray-800 rounded-md shadow border ${
          itemCount > 0 ? "border-red-500" : "border-gray-200 dark:border-gray-700"
        }`}
      >
        <button
          className="flex items-center justify-between p-4 cursor-pointer w-full text-left"
          onClick={onToggleVisibility}
          aria-expanded={isVisible}
          aria-label={t(isVisible ? 'structure.hideSectionNamed' : 'structure.showSectionNamed', { title: columnTitle })}
        >
          <h2 className="text-xl font-semibold dark:text-white">
            {columnTitle} <span className="ml-2 text-sm bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 px-2 py-0.5 rounded-full">{itemCount}</span>
          </h2>
          <svg
            className={`w-6 h-6 transform transition-transform duration-200 ${
              isVisible ? "rotate-0" : "-rotate-90"
            }`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
        {isVisible && (
          <div
            // On the wide board the cards stand side by side in a grid: the hand reads them by rows.
            {...moverContainerProps(AMBIGUOUS_LANE_ID, THOUGHT_KIND, focusedColumn ? 'list' : 'grid')}
            className={`min-h-[100px] ${structureBodyPaddingClass} ${
              !focusedColumn ? `${structureThoughtGridClass} gap-4` : 'space-y-3'
            } ${gap ? 'rounded-b-md bg-blue-50/40 dark:bg-blue-900/10' : ''}`}
          >
            {withGap(safeItems, item => item.id, gap, item => (
              <SortableItem
                key={item.id}
                item={item}
                containerId="ambiguous"
                onEdit={onEdit}
                showDeleteIcon={true}
                onDelete={onDelete}
                isDeleting={item.id === deletingItemId}
                // A locked thought keeps its place here as in every other lane: it stays, the others go around it.
                isLocked={Boolean(item.isLocked)}
              />
            ))}
            {empty && !gap && <EmptyLaneInvitation container="ambiguous" />}
            {!empty && (
              <div className="col-span-full">
                <TrailingInvitation />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
