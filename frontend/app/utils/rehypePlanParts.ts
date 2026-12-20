import { planPartOfName, type PlanPart } from '@/utils/planLaw';
import { planBlocks, textOf } from '@/utils/planPartBlocks';

import type { Element, Root } from 'hast';

/** The mark a part's name carries on screen, for the component that colours it. */
export const PLAN_PART_ATTRIBUTE = 'data-plan-part';

/** The mark of a numbered step that holds parts, for the spacing between steps; a step of a note's plan has none. */
export const PLAN_STEP_ATTRIBUTE = 'data-plan-step';

const markSteps = (parent: Root | Element): boolean => {
  let holds = false;
  for (const child of parent.children) {
    if (child.type !== 'element') continue;
    const inside = markSteps(child);
    if (inside && child.tagName === 'li' && parent.type === 'element' && parent.tagName === 'ol') child.properties = { ...child.properties, dataPlanStep: '' };
    holds ||= inside || child.properties.dataPlanPart !== undefined;
  }
  return holds;
};

/**
 * Marks the name of each part («**Пример:**») so the screen can colour it. Runs after sanitizing: only the app writes
 * the mark. Only a bold name at the beginning of its line is one — the word «Пример» inside a sentence is a word.
 */
export function rehypePlanParts() {
  return (tree: Root) => {
    for (const { node, part } of planBlocks(tree)) {
      const first = node.children.find((child) => !(child.type === 'text' && !child.value.trim()));
      if (!part || first?.type !== 'element' || first.tagName !== 'strong' || planPartOfName(textOf(first)) !== part) continue;
      (first as Element).properties = { ...first.properties, dataPlanPart: part satisfies PlanPart };
    }
    markSteps(tree);
  };
}
