import { ChevronDown } from 'lucide-react';
import { useId } from 'react';

import { useInPlaceList } from '@/hooks/useInPlaceList';
import { isVisualSectionKey } from '@/utils/sermonVisualOrder';
import { useTranslation } from '@locales/useTranslation';

import { OutlinePointList } from './OutlinePointList';

import type { OutlinePointGroups } from './OutlinePointOptions';
import type { SermonOutline } from '@/models/models';

interface ThoughtOutlineFieldProps {
  sermonOutline?: SermonOutline;
  section?: string;
  outlinePointId?: string | null;
  subPointId?: string | null;
  onSelect: (outlinePointId: string | null, subPointId: string | null) => void;
  disabled?: boolean;
}

function filterPoints(outline: SermonOutline | undefined, section?: string): OutlinePointGroups {
  if (!outline) return {};
  if (isVisualSectionKey(section) && section !== 'ambiguous') {
    return Array.isArray(outline[section]) ? { [section]: outline[section] } : {};
  }
  return {
    introduction: Array.isArray(outline.introduction) ? outline.introduction : [],
    main: Array.isArray(outline.main) ? outline.main : [],
    conclusion: Array.isArray(outline.conclusion) ? outline.conclusion : [],
  };
}

/** Choosing a location updates the editor draft; no write or acceptance policy lives here. */
export function ThoughtOutlineField({ sermonOutline, section, outlinePointId, subPointId, onSelect, disabled = false }: ThoughtOutlineFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const { open, setOpen, closeToTrigger, rootRef, triggerRef } = useInPlaceList();
  const groups = filterPoints(sermonOutline, section);
  const point = outlinePointId ? Object.values(groups).flat().find(candidate => candidate?.id === outlinePointId) : undefined;
  const subPoint = point?.subPoints?.find(candidate => candidate.id === subPointId);
  const label = point ? (subPoint ? `${point.text} / ${subPoint.text}` : point.text) : t('editThought.noSermonPoint');
  return <div className="mb-2" ref={rootRef}>
    <label htmlFor={id} className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('editThought.outlinePointLabel')}</label>
    <div className="relative">
      <button ref={triggerRef} id={id} type="button" disabled={disabled} aria-expanded={open} onClick={() => setOpen(current => !current)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${point
          ? 'border-blue-200 bg-blue-50/50 text-gray-800 dark:border-blue-800 dark:bg-blue-900/30 dark:text-gray-200'
          : 'border-gray-300 text-gray-500 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-400'} hover:border-blue-300 dark:hover:border-blue-700`}>
        <span className="truncate text-sm">{label}</span><ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <OutlinePointList anchor={triggerRef} widthClassName="w-full" groups={groups} outlinePointId={outlinePointId} subPointId={subPointId} disabled={disabled}
        onSelect={(pointId, subId) => { if (!disabled) { onSelect(pointId, subId); closeToTrigger(); } }} />}
    </div>
  </div>;
}
