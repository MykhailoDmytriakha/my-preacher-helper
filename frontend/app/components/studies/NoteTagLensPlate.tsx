'use client';

import { TagIcon } from '@heroicons/react/24/outline';
import React from 'react';

import { Chip } from '@/components/ui/Chip';
import { useTranslation } from '@locales/useTranslation';

import type { TagLens } from '@/utils/noteTagUsage';

/**
 * THE TAG THE ARROWS GO BY — beside a note's ‹ N / M › when it was opened from the tags overview: the arrows then go
 * through the notes with these tags only, and the plate says so; its ✕ gives the arrows every note back (the owner,
 * 2026-11-30, board «Теги заметки — где ещё»). Without it «3 / 10» would not say why ten.
 */
export function NoteTagLensPlate({ lens, onClear }: { lens: TagLens; onClear: () => void }) {
  const { t } = useTranslation();
  const join = ` ${t(lens.match === 'any' ? 'studiesWorkspace.tagOverview.joinAny' : 'studiesWorkspace.tagOverview.joinAll')} `;
  const names = lens.tags.join(join);
  return (
    // One line, cut short with «…» where the tags run long: it stands in a header row of fixed height.
    <Chip
      tone="emerald"
      size="sm"
      className="max-w-full"
      icon={<TagIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      title={t('studiesWorkspace.tagOverview.browsingBy', { tags: names })}
      onRemove={onClear}
      removeLabel={t('studiesWorkspace.tagOverview.browseAll')}
    >
      <span className="min-w-0 truncate">{names}</span>
    </Chip>
  );
}

export default NoteTagLensPlate;
