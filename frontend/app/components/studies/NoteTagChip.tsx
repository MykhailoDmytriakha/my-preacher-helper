'use client';

import React from 'react';

import { Chip, type ChipSize } from '@/components/ui/Chip';
import { useTranslation } from '@locales/useTranslation';

interface NoteTagChipProps {
  tag: string;
  /**
   * How many notes other than the open one carry the tag (`otherNotesPerTag`). Zero: this note is its only one — the
   * chip is outlined. Unknown while the notes are still being read: a plain chip, so a tag is never shown as «only
   * here» before the list says so.
   */
  others: number | undefined;
  selected?: boolean;
  size?: ChipSize;
  onClick?: () => void;
  /** The ✕ that takes the tag off the note, while it is edited. */
  onRemove?: () => void;
  /** A leading mark — the tick of a chosen tag in the overview. */
  icon?: React.ReactNode;
}

/**
 * A TAG OF THE OPEN NOTE — one look on the note's page and in the tags overview (the owner, 2026-11-30, board «Теги
 * заметки — где ещё», «Число и контур»): a tag other notes carry too shows how many; a tag of this note only is
 * outlined. Its name for a screen reader and its tooltip say the same in words.
 */
export function NoteTagChip({ tag, others, selected = false, size = 'md', onClick, onRemove, icon }: NoteTagChipProps) {
  const { t } = useTranslation();
  const said = others === undefined
    ? undefined
    : others > 0
      ? t('studiesWorkspace.tagOverview.alsoIn', { tag, count: others })
      : t('studiesWorkspace.tagOverview.onlyHere', { tag });
  return (
    <Chip
      tone="emerald"
      size={size}
      wrapLabel
      outlined={others === 0}
      count={others ? others : undefined}
      selected={selected}
      onClick={onClick}
      onRemove={onRemove}
      removeLabel={t('studiesWorkspace.removeTag', { tag })}
      ariaLabel={said}
      title={said}
      icon={icon}
    >
      {tag}
    </Chip>
  );
}

export default NoteTagChip;
