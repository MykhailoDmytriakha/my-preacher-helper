'use client';

import React, { createContext, useContext, useMemo, type CSSProperties, type ReactNode } from 'react';

import { useTags } from '@/hooks/useTags';
import { getContrastColor } from '@/utils/color';
import { planPartOfName, type LabelledPart } from '@/utils/planLaw';
import { PLAN_PART_ATTRIBUTE } from '@/utils/rehypePlanParts';
import { PLAN_PART_COLORS } from '@/utils/themeColors';

type PartColors = Record<LabelledPart, string>;
const PartColorsContext = createContext<PartColors | null>(null);

/**
 * THE NAMES OF A PLAN'S PARTS WEAR THE COLOURS OF HIS MARKS (owner, 2026-12-20): «Пример:» in the plan is the colour his
 * tag «Примеры» has on the thought beside it. A part he has no tag for keeps the app's own colour. Only the screens where
 * the plan is prepared and read are wrapped in this; a document is not, and there a name is a bold word.
 */
export function PlanPartColors({ ownerId, children }: { ownerId?: string | null; children: ReactNode }) {
  const { customTags } = useTags(ownerId);
  const colors = useMemo<PartColors>(() => {
    const own = customTags.flatMap(({ name, color }) => {
      const part = planPartOfName(name);
      return part && part !== 'text' && color ? [[part, color] as const] : [];
    });
    return { ...PLAN_PART_COLORS, ...Object.fromEntries(own) };
  }, [customTags]);
  return <PartColorsContext.Provider value={colors}>{children}</PartColorsContext.Provider>;
}

/**
 * The colour travels as CSS variables and is painted by classes: copied or printed, the name is a bold word again and
 * no plate is left around it.
 */
const NAME_CLASSES = 'mr-1 rounded-md bg-[color:var(--plan-part)] box-decoration-clone px-1.5 py-0.5 text-[0.85em] font-semibold text-[color:var(--plan-part-ink)] '
  + 'print:mr-0 print:bg-transparent print:p-0 print:text-[1em] print:text-inherit';

/** The name of a part in its colour, or as a bold word where the screen gives it none. */
export function PlanPartName({ part, children, ...props }: React.ComponentProps<'strong'> & { part?: LabelledPart }) {
  const colors = useContext(PartColorsContext);
  const color = part && colors?.[part];
  if (!color) return <strong {...props}>{children}</strong>;
  return (
    <strong {...props} className={NAME_CLASSES} style={{ '--plan-part': color, '--plan-part-ink': getContrastColor(color) } as CSSProperties}>
      {children}
    </strong>
  );
}

/** `strong` of a plan: the name of a part in its colour, any other bold word as it is. */
export function PlanStrong({ node: _node, ...props }: React.ComponentProps<'strong'> & { node?: unknown; [PLAN_PART_ATTRIBUTE]?: string }) {
  return <PlanPartName {...props} part={props[PLAN_PART_ATTRIBUTE] as LabelledPart | undefined} />;
}
