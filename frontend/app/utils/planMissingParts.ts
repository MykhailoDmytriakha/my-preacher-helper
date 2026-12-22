import { readMarkdownHtml } from '@/utils/markdownHtml';
import { isReference } from '@/utils/notePlanMarkdown';
import { EXPECTED_PARTS, type ExpectedPart, type PlanPart, type PlanSection } from '@/utils/planLaw';
import { planBlocks } from '@/utils/planPartBlocks';

/**
 * WHICH PART OF THE LAW A PLAN LACKS (owner, 2026-12-20: «примера нет», «применения нет») — a quiet word to the preacher
 * while he prepares. It is read from the text that stands in the plan NOW, his own edits included, never from a model's
 * answer, and it is no part of that text: nothing saves, prints, exports, speaks or preaches it.
 *
 * A text that names no part at all — written before the law, from a note, or by hand in his own way — is not measured:
 * its example may well be there without the word «Пример», and a line that says otherwise would lie. Verses alone, with
 * no other word beside them, do lack every part.
 */
export function planMissingParts(section: PlanSection, cells: readonly string[]): ExpectedPart[] {
  const parts = new Set<PlanPart>();
  let other = false;
  for (const cell of cells) {
    if (!cell.trim()) continue;
    for (const block of planBlocks(readMarkdownHtml(cell))) {
      if (block.part) { if (block.filled) parts.add(block.part); } else if (isReference(block.text)) parts.add('text'); else other = true;
    }
  }
  if (!parts.size || (other && ![...parts].some((part) => part !== 'text'))) return [];
  const has = (part: ExpectedPart) => (part === 'hook' ? parts.has('text') || parts.has('example') : parts.has(part));
  return EXPECTED_PARTS[section].filter((part) => !has(part));
}
